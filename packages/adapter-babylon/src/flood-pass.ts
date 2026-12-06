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
  buildDroplet,
  FLOOD_WORKGROUP_SIZE,
  type FloodSimulationDescriptor,
  type VisualPreset,
} from '@ltb/core';

const VERTEX_SHADER_NAME = 'ltbFloodParticleVertexShader';
const FRAGMENT_SHADER_NAME = 'ltbFloodParticlePixelShader';
const DROPLET_VERTEX_SHADER_NAME = 'ltbFloodDropletVertexShader';
const DROPLET_FRAGMENT_SHADER_NAME = 'ltbFloodDropletPixelShader';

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

  if (!ShaderStore.ShadersStoreWGSL[DROPLET_VERTEX_SHADER_NAME]) {
    ShaderStore.ShadersStoreWGSL[DROPLET_VERTEX_SHADER_NAME] = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute particlePos: vec4f;
uniform worldViewProjection: mat4x4f;
varying vFoam: f32;
varying vNormal: vec3f;
varying vWorldPos: vec3f;

@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let worldPos = vertexInputs.position + vertexInputs.particlePos.xyz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(worldPos, 1.0);
  vertexOutputs.vFoam = vertexInputs.particlePos.w;
  vertexOutputs.vNormal = vertexInputs.normal;
  vertexOutputs.vWorldPos = worldPos;
}
`;
  }

  if (!ShaderStore.ShadersStoreWGSL[DROPLET_FRAGMENT_SHADER_NAME]) {
    ShaderStore.ShadersStoreWGSL[DROPLET_FRAGMENT_SHADER_NAME] = /* wgsl */ `
uniform eyePos: vec3f;
varying vFoam: f32;
varying vNormal: vec3f;
varying vWorldPos: vec3f;

@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let N = normalize(input.vNormal);
  let V = normalize(uniforms.eyePos - input.vWorldPos);
  let L = normalize(vec3f(0.55, 0.82, 0.35));
  let ndotl = max(dot(N, L), 0.0);
  let H = normalize(L + V);
  let spec = pow(max(dot(N, H), 0.0), 48.0);
  let fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  let waterBase = mix(
    vec3f(0.02, 0.24, 0.46),
    vec3f(0.12, 0.62, 0.86),
    clamp(input.vFoam * 1.1, 0.0, 1.0)
  );
  let foam = smoothstep(0.52, 0.95, input.vFoam);
  let shaded = waterBase * (0.45 + ndotl * 0.55)
    + vec3f(0.58, 0.85, 1.0) * (fresnel * 0.55)
    + vec3f(1.0, 0.98, 0.92) * (spec * 0.9);
  let col = mix(shaded, vec3f(0.93, 0.98, 1.0), foam * 0.85);
  fragmentOutputs.color = vec4f(col, 1.0);
}
`;
  }
}

export class BabylonFloodPass {
  readonly mesh: Mesh;
  private readonly scene: Scene;
  private readonly isShowcase: boolean;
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
    visualPreset: VisualPreset = 'baseline',
  ) {
    ensureFloodShadersRegistered();
    this.scene = scene;
    this.isShowcase = visualPreset === 'showcase';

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
    const geomData = this.isShowcase
      ? buildDroplet(0.11)
      : buildBox([-0.07, -0.07, -0.07], [0.07, 0.07, 0.07]);
    const vd = new VertexData();
    vd.positions = geomData.positions;
    vd.normals = geomData.normals;
    vd.uvs = geomData.uvs;
    vd.indices = geomData.indices;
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

    const shaderKey = this.isShowcase ? 'ltbFloodDroplet' : 'ltbFloodParticle';
    this.material = new ShaderMaterial(
      'ltbFloodParticleMat',
      scene,
      { vertex: shaderKey, fragment: shaderKey },
      {
        attributes: this.isShowcase
          ? ['position', 'normal', 'particlePos']
          : ['position', 'particlePos'],
        uniforms: this.isShowcase
          ? ['worldViewProjection', 'eyePos']
          : ['worldViewProjection'],
        shaderLanguage: ShaderLanguage.WGSL,
        needAlphaBlending: false,
        needAlphaTesting: false,
      },
    );
    if (this.isShowcase && scene.activeCamera) {
      this.material.setVector3('eyePos', scene.activeCamera.position);
    }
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
    if (this.isShowcase && this.scene.activeCamera) {
      this.material.setVector3('eyePos', this.scene.activeCamera.position);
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
