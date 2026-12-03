import {
  ComputeShader,
  Constants,
  Mesh,
  ShaderLanguage,
  ShaderMaterial,
  ShaderStore,
  StorageBuffer,
  UniformBuffer,
  VertexBuffer,
  VertexData,
  type Scene,
  type WebGPUEngine,
} from '@babylonjs/core';
import {
  BABYLON_FLOOD_COMPUTE_WGSL,
  buildBox,
  FLOOD_WORKGROUP_SIZE,
  type FloodSimulationDescriptor,
} from '@ltb/core';

const VERTEX_SHADER_NAME = 'ltbFloodParticleVertexShader';
const FRAGMENT_SHADER_NAME = 'ltbFloodParticlePixelShader';

function ensureFloodShadersRegistered(): void {
  if (!ShaderStore.ShadersStoreWGSL[VERTEX_SHADER_NAME]) {
    ShaderStore.ShadersStoreWGSL[VERTEX_SHADER_NAME] = /* wgsl */ `
attribute position: vec3f;
attribute particlePos: vec4f;
uniform worldViewProjection: mat4x4f;
varying vFoam: f32;

@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let worldPos = vertexInputs.position + vertexInputs.particlePos.xyz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(worldPos, 1.0);
  vertexOutputs.vFoam = vertexInputs.particlePos.w;
}
`;
  }

  if (!ShaderStore.ShadersStoreWGSL[FRAGMENT_SHADER_NAME]) {
    ShaderStore.ShadersStoreWGSL[FRAGMENT_SHADER_NAME] = /* wgsl */ `
varying vFoam: f32;

@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let deepBlue = vec3f(0.06, 0.44, 0.86);
  let foamWhite = vec3f(0.88, 0.97, 1.0);
  let col = mix(deepBlue, foamWhite, clamp(input.vFoam, 0.0, 1.0));
  fragmentOutputs.color = vec4f(col, 1.0);
}
`;
  }
}

export class BabylonFloodPass {
  readonly mesh: Mesh;
  private readonly particleCount: number;
  private readonly maxObstacles: number;
  private readonly workgroupsX: number;
  private readonly bMin: readonly [number, number, number];
  private readonly bMax: readonly [number, number, number];
  private readonly nx: number;
  private readonly ny: number;
  private readonly nz: number;
  private readonly posStorage: StorageBuffer;
  private readonly velStorage: StorageBuffer;
  private readonly voxelStorage: StorageBuffer;
  private readonly obstacleStorage: StorageBuffer;
  private readonly paramsUbo: UniformBuffer;
  private readonly computeShader: ComputeShader;
  private readonly posVertexBuffer: VertexBuffer;
  private readonly material: ShaderMaterial;
  private readonly obstacleBuffer: Float32Array;

  constructor(
    engine: WebGPUEngine,
    scene: Scene,
    desc: FloodSimulationDescriptor,
  ) {
    ensureFloodShadersRegistered();

    this.particleCount = desc.particleCount;
    this.maxObstacles = Math.max(1, desc.maxObstacles);
    this.workgroupsX = Math.ceil(this.particleCount / FLOOD_WORKGROUP_SIZE);
    this.bMin = desc.voxelGrid.bounds.min;
    this.bMax = desc.voxelGrid.bounds.max;
    this.nx = desc.voxelGrid.nx;
    this.ny = desc.voxelGrid.ny;
    this.nz = desc.voxelGrid.nz;

    const posUsage =
      Constants.BUFFER_CREATIONFLAG_VERTEX |
      Constants.BUFFER_CREATIONFLAG_STORAGE |
      Constants.BUFFER_CREATIONFLAG_WRITE;
    const storageUsage =
      Constants.BUFFER_CREATIONFLAG_STORAGE |
      Constants.BUFFER_CREATIONFLAG_WRITE;

    this.posStorage = new StorageBuffer(engine, this.particleCount * 16, posUsage);
    this.posStorage.update(desc.initialPositions);

    this.velStorage = new StorageBuffer(
      engine,
      this.particleCount * 16,
      storageUsage,
    );
    this.velStorage.update(desc.initialVelocities);

    this.voxelStorage = new StorageBuffer(
      engine,
      desc.voxelGrid.data.byteLength,
      storageUsage,
    );
    this.voxelStorage.update(desc.voxelGrid.data);

    this.obstacleBuffer = new Float32Array(this.maxObstacles * 4);
    this.obstacleStorage = new StorageBuffer(
      engine,
      this.obstacleBuffer.byteLength,
      storageUsage,
    );
    this.obstacleStorage.update(this.obstacleBuffer);

    this.paramsUbo = new UniformBuffer(engine, undefined, true, 'floodParams');
    this.paramsUbo.addUniform('bMinDt', 4);
    this.paramsUbo.addUniform('bMaxTime', 4);
    this.paramsUbo.addUniform('gridDimsCount', 4);
    this.paramsUbo.addUniform('obstacleMeta', 4);
    this.paramsUbo.create();
    this.writeUniforms(0, 0, 0);

    this.computeShader = new ComputeShader(
      'ltbFloodSim',
      engine,
      { computeSource: BABYLON_FLOOD_COMPUTE_WGSL },
      {
        bindingsMapping: {
          positions: { group: 0, binding: 0 },
          velocities: { group: 0, binding: 1 },
          voxels: { group: 0, binding: 2 },
          obstacles: { group: 0, binding: 3 },
          params: { group: 0, binding: 4 },
        },
      },
    );

    this.computeShader.setStorageBuffer('positions', this.posStorage);
    this.computeShader.setStorageBuffer('velocities', this.velStorage);
    this.computeShader.setStorageBuffer('voxels', this.voxelStorage);
    this.computeShader.setStorageBuffer('obstacles', this.obstacleStorage);
    this.computeShader.setUniformBuffer('params', this.paramsUbo);

    const mesh = new Mesh('floodParticles', scene);
    const box = buildBox([-0.07, -0.07, -0.07], [0.07, 0.07, 0.07]);
    const vd = new VertexData();
    vd.positions = box.positions;
    vd.normals = box.normals;
    vd.uvs = box.uvs;
    vd.indices = box.indices;
    vd.applyToMesh(mesh, false);

    this.posVertexBuffer = new VertexBuffer(
      engine,
      this.posStorage.getBuffer(),
      'particlePos',
      {
        updatable: false,
        instanced: true,
        size: 4,
        type: VertexBuffer.FLOAT,
        stride: 16,
        offset: 0,
        useBytes: true,
        divisor: 1,
        takeBufferOwnership: false,
      },
    );
    mesh.setVerticesBuffer(this.posVertexBuffer);
    mesh.forcedInstanceCount = this.particleCount;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.freezeWorldMatrix();

    this.material = new ShaderMaterial(
      'ltbFloodParticleMat',
      scene,
      { vertex: 'ltbFloodParticle', fragment: 'ltbFloodParticle' },
      {
        attributes: ['position', 'particlePos'],
        uniforms: ['worldViewProjection'],
        shaderLanguage: ShaderLanguage.WGSL,
        needAlphaBlending: false,
        needAlphaTesting: false,
      },
    );
    this.material.backFaceCulling = true;
    mesh.material = this.material;
    this.mesh = mesh;
  }

  private writeUniforms(
    dtS: number,
    timeS: number,
    obstacleCount: number,
  ): void {
    this.paramsUbo.updateFloat4(
      'bMinDt',
      this.bMin[0],
      this.bMin[1],
      this.bMin[2],
      dtS,
    );
    this.paramsUbo.updateFloat4(
      'bMaxTime',
      this.bMax[0],
      this.bMax[1],
      this.bMax[2],
      timeS,
    );
    this.paramsUbo.updateUInt4(
      'gridDimsCount',
      this.nx,
      this.ny,
      this.nz,
      this.particleCount,
    );
    this.paramsUbo.updateUInt4('obstacleMeta', obstacleCount, 0, 0, 0);
    this.paramsUbo.update();
  }

  async warmupAsync(): Promise<void> {
    await this.computeShader.dispatchWhenReady(0, 1, 1);
  }

  setEnabled(enabled: boolean): void {
    this.mesh.setEnabled(enabled);
  }

  update(
    dtS: number,
    timeS: number,
    obstacles: Float32Array,
    dirty: boolean,
  ): void {
    const count = Math.min(this.maxObstacles, Math.floor(obstacles.length / 4));
    this.writeUniforms(dtS, timeS, count);
    if (dirty && count > 0) {
      this.obstacleBuffer.set(obstacles.subarray(0, count * 4));
      this.obstacleStorage.update(this.obstacleBuffer);
    }
  }

  dispatch(): void {
    this.computeShader.dispatch(this.workgroupsX, 1, 1);
  }

  getGpuComputeMs(): number {
    const counter = this.computeShader.gpuTimeInFrame?.counter;
    if (!counter || counter.count <= 0) {
      return Number.NaN;
    }
    return counter.current * 1e-6;
  }

  dispose(): void {
    this.posVertexBuffer.dispose();
    this.posStorage.dispose();
    this.velStorage.dispose();
    this.voxelStorage.dispose();
    this.obstacleStorage.dispose();
    this.paramsUbo.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
