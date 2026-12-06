import * as THREE from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  Fn,
  fract,
  If,
  instanceIndex,
  length,
  Loop,
  max,
  min,
  mix,
  normalLocal,
  normalize,
  positionLocal,
  pow,
  select,
  sin,
  smoothstep,
  storage,
  uint,
  uniform,
  vec3,
  vec4,
  wgslFn,
} from 'three/tsl';
import {
  buildDroplet,
  FLOOD_WORKGROUP_SIZE,
  WGSL_FLOOD_COLLIDE_OBSTACLE,
  WGSL_FLOOD_INTEGRATE_POS,
  WGSL_FLOOD_INTEGRATE_VEL,
  type FloodSimulationDescriptor,
  type ShaderMode,
  type VisualPreset,
} from '@ltb/core';

export class ThreeFloodPass {
  readonly mesh: THREE.InstancedMesh;
  private readonly particleCount: number;
  private readonly maxObstacles: number;
  private readonly particleGeom: THREE.BufferGeometry;
  private readonly particleMat: THREE.MeshBasicNodeMaterial;
  private readonly obstacleArray: Float32Array;
  private readonly obstacleAttr: THREE.StorageBufferAttribute;
  private readonly uDt = uniform(1 / 60);
  private readonly uTimeS = uniform(0);
  private readonly uObstacleCount = uniform(0, 'uint');
  private readonly computeNode: THREE.ComputeNode;

  constructor(
    desc: FloodSimulationDescriptor,
    shaderMode: ShaderMode,
    visualPreset: VisualPreset = 'baseline',
  ) {
    this.particleCount = desc.particleCount;
    this.maxObstacles = Math.max(1, desc.maxObstacles);

    const posAttr = new THREE.StorageInstancedBufferAttribute(
      new Float32Array(desc.initialPositions),
      4,
    );
    const velAttr = new THREE.StorageInstancedBufferAttribute(
      new Float32Array(desc.initialVelocities),
      4,
    );
    const voxelAttr = new THREE.StorageBufferAttribute(
      new Uint32Array(desc.voxelGrid.data),
      1,
    );
    this.obstacleArray = new Float32Array(this.maxObstacles * 4);
    this.obstacleAttr = new THREE.StorageBufferAttribute(this.obstacleArray, 4);

    const posStorage = storage(posAttr, 'vec4', this.particleCount);
    const posReadStorage = storage(posAttr, 'vec4', this.particleCount).toReadOnly();
    const velStorage = storage(velAttr, 'vec4', this.particleCount);
    const voxelStorage = storage(
      voxelAttr,
      'uint',
      desc.voxelGrid.data.length,
    ).toReadOnly();
    const obstacleStorage = storage(
      this.obstacleAttr,
      'vec4',
      this.maxObstacles,
    ).toReadOnly();

    const uBoundsMin = uniform(
      new THREE.Vector3(
        desc.voxelGrid.bounds.min[0],
        desc.voxelGrid.bounds.min[1],
        desc.voxelGrid.bounds.min[2],
      ),
    );
    const uBoundsMax = uniform(
      new THREE.Vector3(
        desc.voxelGrid.bounds.max[0],
        desc.voxelGrid.bounds.max[1],
        desc.voxelGrid.bounds.max[2],
      ),
    );

    const nx = desc.voxelGrid.nx;
    const ny = desc.voxelGrid.ny;
    const nz = desc.voxelGrid.nz;

    const integrateVelWgsl =
      shaderMode === 'shared-wgsl' ? wgslFn(WGSL_FLOOD_INTEGRATE_VEL) : null;
    const collideObsWgsl =
      shaderMode === 'shared-wgsl' ? wgslFn(WGSL_FLOOD_COLLIDE_OBSTACLE) : null;
    const integratePosWgsl =
      shaderMode === 'shared-wgsl' ? wgslFn(WGSL_FLOOD_INTEGRATE_POS) : null;

    const countU = uint(this.particleCount);
    const nxU = uint(nx);
    const nzU = uint(nz);
    const maxGxF = float(nx - 1);
    const maxGyF = float(ny - 1);
    const maxGzF = float(nz - 1);
    const uDt = this.uDt;
    const uTimeS = this.uTimeS;
    const uObstacleCount = this.uObstacleCount;

    const stepFn = Fn(() => {
      If(instanceIndex.lessThan(countU), () => {
        const pos = posStorage.element(instanceIndex).toVar();
        const vel = velStorage.element(instanceIndex).toVar();

        const span = max(uBoundsMax.sub(uBoundsMin), vec3(0.001, 0.001, 0.001));
        const uvw = clamp(
          pos.xyz.sub(uBoundsMin).div(span),
          vec3(0.0, 0.0, 0.0),
          vec3(0.9999, 0.9999, 0.9999),
        );
        const gx = min(uvw.x.mul(float(nx)).floor(), maxGxF).toUint();
        const gy = min(uvw.y.mul(float(ny)).floor(), maxGyF).toUint();
        const gz = min(uvw.z.mul(float(nz)).floor(), maxGzF).toUint();
        const vIdx = gx.add(nxU.mul(gz.add(nzU.mul(gy))));
        const voxelHit = float(voxelStorage.element(vIdx));

        if (integrateVelWgsl && collideObsWgsl && integratePosWgsl) {
          vel.assign(
            integrateVelWgsl({
              pos,
              vel,
              dt: uDt,
              timeS: uTimeS,
              bMin: uBoundsMin,
              bMax: uBoundsMax,
              voxelHit,
            }),
          );

          Loop(
            { start: uint(0), end: uObstacleCount, type: 'uint', condition: '<' },
            ({ i }) => {
              vel.assign(
                collideObsWgsl({
                  pos,
                  vel,
                  obs: obstacleStorage.element(i),
                }),
              );
            },
          );

          const nextPos = integratePosWgsl({
            pos,
            vel,
            dt: uDt,
            bMin: uBoundsMin,
            bMax: uBoundsMax,
          });
          velStorage.element(instanceIndex).assign(vel);
          posStorage.element(instanceIndex).assign(nextPos);
        } else {
          const vx = vel.x.add(float(1.65).mul(uDt)).mul(0.996).toVar();
          const vy = vel.y.sub(float(9.81).mul(uDt)).mul(0.996).toVar();
          const wave = sin(
            uTimeS.mul(2.1).add(vel.w.mul(6.283185)).add(pos.x.mul(0.25)),
          );
          const vz = vel.z.add(wave.mul(0.9).mul(uDt)).mul(0.996).toVar();

          If(pos.y.lessThanEqual(0.12).and(vy.lessThan(0.0)), () => {
            vy.assign(vy.negate().mul(0.35));
            vx.mulAssign(0.96);
            vz.mulAssign(0.96);
          });

          If(voxelHit.greaterThan(0.5), () => {
            vx.assign(abs(vx).negate().mul(0.45).sub(0.6));
            const side = select(
              fract(pos.z.mul(0.37).add(vel.w)).greaterThanEqual(0.5),
              float(1.0),
              float(-1.0),
            );
            vz.addAssign(side.mul(2.2));
            vy.assign(max(vy, 0.45));
          });

          If(pos.z.lessThan(uBoundsMin.z.add(0.5)).and(vz.lessThan(0.0)), () => {
            vz.assign(vz.negate().mul(0.7));
          });
          If(pos.z.greaterThan(uBoundsMax.z.sub(0.5)).and(vz.greaterThan(0.0)), () => {
            vz.assign(vz.negate().mul(0.7));
          });

          If(pos.x.greaterThan(uBoundsMax.x.sub(0.5)), () => {
            vx.assign(float(4.2).add(fract(vel.w.mul(7.13)).mul(2.5)));
            vy.assign(0.2);
            vz.assign(fract(vel.w.mul(3.71)).sub(0.5).mul(1.4));
          });

          const curVel = vec4(vx, vy, vz, vel.w).toVar();

          Loop(
            { start: uint(0), end: uObstacleCount, type: 'uint', condition: '<' },
            ({ i }) => {
              const obs = obstacleStorage.element(i);
              If(obs.w.greaterThan(0.0), () => {
                const delta = pos.xyz.sub(obs.xyz);
                const dist = length(delta);
                If(dist.lessThan(obs.w).and(dist.greaterThan(0.0001)), () => {
                  const n = delta.div(dist);
                  const vn = dot(curVel.xyz, n);
                  const nextV = curVel.xyz.toVar();
                  If(vn.lessThan(0.0), () => {
                    nextV.subAssign(n.mul(vn.mul(1.55)));
                  });
                  nextV.addAssign(n.mul(1.4).add(vec3(0.0, 0.45, 0.0)));
                  curVel.assign(vec4(nextV, curVel.w));
                });
              });
            },
          );

          const p = pos.xyz.add(curVel.xyz.mul(uDt)).toVar();
          p.y.assign(max(p.y, 0.08));
          p.z.assign(clamp(p.z, uBoundsMin.z.add(0.4), uBoundsMax.z.sub(0.4)));

          If(p.x.greaterThan(uBoundsMax.x.sub(0.5)), () => {
            p.x.assign(uBoundsMin.x.add(0.6).add(fract(curVel.w.mul(5.31)).mul(3.0)));
            p.y.assign(float(0.25).add(fract(curVel.w.mul(11.7)).mul(2.2)));
          });

          const speedNorm = clamp(length(curVel.xyz).div(9.0), 0.0, 1.0);
          velStorage.element(instanceIndex).assign(curVel);
          posStorage.element(instanceIndex).assign(vec4(p, speedNorm));
        }
      });
    });

    this.computeNode = stepFn().compute(this.particleCount, [FLOOD_WORKGROUP_SIZE]);

    if (visualPreset === 'showcase') {
      const droplet = buildDroplet(0.11);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(droplet.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(droplet.normals, 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(droplet.uvs, 2));
      geom.setIndex(new THREE.BufferAttribute(droplet.indices, 1));
      this.particleGeom = geom;
    } else {
      this.particleGeom = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    }

    this.particleMat = new THREE.MeshBasicNodeMaterial();

    const pNode = posReadStorage.element(instanceIndex);
    const worldPos = positionLocal.add(pNode.xyz);
    this.particleMat.positionNode = worldPos;

    if (visualPreset === 'showcase') {
      const N = normalize(normalLocal);
      const V = normalize(cameraPosition.sub(worldPos));
      const L = normalize(vec3(0.55, 0.82, 0.35));
      const ndotl = max(dot(N, L), 0.0);
      const H = normalize(L.add(V));
      const spec = pow(max(dot(N, H), 0.0), 48.0);
      const fresnel = pow(float(1.0).sub(max(dot(N, V), 0.0)), 3.0);
      const waterBase = mix(
        vec3(0.02, 0.24, 0.46),
        vec3(0.12, 0.62, 0.86),
        clamp(pNode.w.mul(1.1), 0.0, 1.0),
      );
      const foam = smoothstep(0.52, 0.95, pNode.w);
      const shaded = waterBase
        .mul(float(0.45).add(ndotl.mul(0.55)))
        .add(vec3(0.58, 0.85, 1.0).mul(fresnel.mul(0.55)))
        .add(vec3(1.0, 0.98, 0.92).mul(spec.mul(0.9)));
      this.particleMat.colorNode = mix(
        shaded,
        vec3(0.93, 0.98, 1.0),
        foam.mul(0.85),
      );
    } else {
      this.particleMat.colorNode = mix(
        vec3(0.06, 0.44, 0.86),
        vec3(0.88, 0.97, 1.0),
        pNode.w,
      );
    }

    this.mesh = new THREE.InstancedMesh(
      this.particleGeom,
      this.particleMat,
      this.particleCount,
    );
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
  }

  async compileAsync(renderer: THREE.WebGPURenderer): Promise<void> {
    await renderer.compileComputeAsync(this.computeNode);
  }

  update(
    dtS: number,
    timeS: number,
    obstacles: Float32Array,
    dirty: boolean,
  ): void {
    this.uDt.value = dtS;
    this.uTimeS.value = timeS;
    const count = Math.min(this.maxObstacles, Math.floor(obstacles.length / 4));
    this.uObstacleCount.value = count;
    if (dirty && count > 0) {
      this.obstacleArray.set(obstacles.subarray(0, count * 4));
      this.obstacleAttr.needsUpdate = true;
    }
  }

  dispatch(renderer: THREE.WebGPURenderer): void {
    renderer.compute(this.computeNode);
  }

  dispose(): void {
    this.particleGeom.dispose();
    this.particleMat.dispose();
  }
}
