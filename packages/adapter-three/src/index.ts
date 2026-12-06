import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type {
  AdapterCapabilities,
  AdapterInitOptions,
  Backend,
  EngineAdapter,
  FrameTelemetry,
  LoadMetrics,
  MeshSource,
  SceneDescription,
  SceneMode,
  ShaderMode,
  SimulationState,
  TextureSource,
} from '@ltb/core';
import { ThreeFloodPass } from './flood-pass.js';

const IDENTITY_MATRIX = new THREE.Matrix4();

function ensureFloat32Attribute(geom: THREE.BufferGeometry, name: string): void {
  const attr = geom.getAttribute(name);
  if (!attr) return;
  if (attr instanceof THREE.BufferAttribute && attr.array instanceof Float32Array) {
    return;
  }
  const count = attr.count;
  const itemSize = attr.itemSize;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    out[i * itemSize + 0] = attr.getX(i);
    if (itemSize > 1) out[i * itemSize + 1] = attr.getY(i);
    if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
    if (itemSize > 3) out[i * itemSize + 3] = attr.getW(i);
  }
  geom.setAttribute(name, new THREE.BufferAttribute(out, itemSize));
}

async function detectTimestampQuery(backend: Backend): Promise<boolean> {
  if (backend !== 'webgpu') return false;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return adapter?.features.has('timestamp-query') ?? false;
  } catch {
    return false;
  }
}

export class ThreeAdapter implements EngineAdapter {
  readonly id = 'three';
  readonly name = 'Three.js';
  readonly version = `r${THREE.REVISION}`;

  private renderer: THREE.WebGPURenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private width = 1600;
  private height = 900;
  private backend: Backend = 'webgpu';
  private shaderMode: ShaderMode = 'idiomatic';
  private mode: SceneMode = 'baseline';
  private timestampQueryEnabled = false;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  private envRenderTarget: THREE.RenderTarget | null = null;
  private forkliftMesh: THREE.InstancedMesh | null = null;
  private floodPass: ThreeFloodPass | null = null;
  private lastGpuComputeMs = Number.NaN;
  private lastGpuRenderMs = Number.NaN;
  private computeTimestampPending = false;
  private renderTimestampPending = false;
  private disposed = false;

  async init(
    canvas: HTMLCanvasElement,
    opts: AdapterInitOptions,
  ): Promise<AdapterCapabilities> {
    this.width = opts.width;
    this.height = opts.height;
    this.backend = opts.backend;
    this.shaderMode = opts.shaderMode;
    this.disposed = false;
    this.lastGpuComputeMs = Number.NaN;
    this.lastGpuRenderMs = Number.NaN;
    this.computeTimestampPending = false;
    this.renderTimestampPending = false;

    const renderer = new THREE.WebGPURenderer({
      canvas,
      antialias: false,
      forceWebGL: opts.backend === 'webgl2',
      trackTimestamp: opts.backend === 'webgpu',
    });

    await renderer.init();
    renderer.setPixelRatio(1);
    renderer.setSize(opts.width, opts.height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = opts.visualPreset === 'showcase' ? 1.1 : 1.0;
    renderer.shadowMap.enabled = opts.visualPreset === 'showcase';
    if (opts.visualPreset === 'showcase') {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    this.renderer = renderer;

    const backendTrackTimestamp = Boolean(
      (renderer.backend as { trackTimestamp?: boolean } | undefined)?.trackTimestamp,
    );
    const timestampQuery =
      opts.backend === 'webgpu' &&
      (backendTrackTimestamp || (await detectTimestampQuery(opts.backend)));
    this.timestampQueryEnabled = timestampQuery;

    return {
      backend: opts.backend,
      timestampQuery,
      compute: opts.backend === 'webgpu',
      splats: false,
    };
  }

  private async loadTextures(
    textureSources: readonly TextureSource[],
  ): Promise<Map<string, THREE.Texture>> {
    const textureMap = new Map<string, THREE.Texture>();
    if (textureSources.length === 0 || !this.renderer) return textureMap;

    const hasKtx2 = textureSources.some((t) => t.format === 'ktx2');
    let ktx2Loader: KTX2Loader | null = null;
    if (hasKtx2) {
      ktx2Loader = new KTX2Loader();
      ktx2Loader.setTranscoderPath('/vendor/three/basis/');
      ktx2Loader.detectSupport(this.renderer);
    }

    try {
      for (const src of textureSources) {
        let tex: THREE.Texture;
        if (src.format === 'png') {
          const bmp = await createImageBitmap(
            new Blob([src.bytes], { type: 'image/png' }),
          );
          tex = new THREE.Texture(bmp);
          tex.flipY = false;
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;
        } else {
          const blobUrl = URL.createObjectURL(
            new Blob([src.bytes], { type: 'application/octet-stream' }),
          );
          try {
            tex = await ktx2Loader!.loadAsync(blobUrl);
          } finally {
            URL.revokeObjectURL(blobUrl);
          }
        }

        tex.colorSpace =
          src.colorSpace === 'srgb'
            ? THREE.SRGBColorSpace
            : THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;

        textureMap.set(src.id, tex);
        this.textures.push(tex);
      }
    } finally {
      ktx2Loader?.dispose();
    }

    return textureMap;
  }

  async loadScene(sceneDesc: SceneDescription): Promise<LoadMetrics> {
    if (!this.renderer) {
      throw new Error('ThreeAdapter.init() must be called before loadScene()');
    }

    const isShowcase = sceneDesc.visualPreset === 'showcase';
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isShowcase ? 0x162033 : 0x0f172a);
    if (isShowcase) {
      scene.fog = new THREE.FogExp2(0x162033, 0.0042);
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new RoomEnvironment();
      const envRT = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.9;
      envScene.dispose();
      pmrem.dispose();
      this.envRenderTarget?.dispose();
      this.envRenderTarget = envRT;
    }

    const cam = sceneDesc.camera;
    const camera = new THREE.PerspectiveCamera(
      cam.fovYDeg,
      this.width / this.height,
      cam.near,
      cam.far,
    );
    camera.position.set(cam.position[0], cam.position[1], cam.position[2]);
    camera.lookAt(cam.target[0], cam.target[1], cam.target[2]);
    camera.matrixAutoUpdate = false;
    camera.updateMatrix();

    const [sx, sy, sz] = sceneDesc.lighting.sunDirection;
    const sun = new THREE.DirectionalLight(
      isShowcase ? 0xfff6e5 : 0xffffff,
      sceneDesc.lighting.sunIntensity,
    );
    const refBounds = sceneDesc.batches[0]?.bounds;
    const centerX = refBounds ? (refBounds.min[0] + refBounds.max[0]) / 2 : 0;
    const centerZ = refBounds ? (refBounds.min[2] + refBounds.max[2]) / 2 : 0;
    sun.position.set(centerX + sx * 70, sy * 70, centerZ + sz * 70);
    sun.target.position.set(centerX, 0, centerZ);
    sun.target.updateMatrixWorld();
    scene.add(sun.target);
    if (isShowcase) {
      const halfSpan = refBounds
        ? Math.max(
            24,
            Math.max(
              Math.abs(refBounds.max[0] - refBounds.min[0]),
              Math.abs(refBounds.max[2] - refBounds.min[2]),
            ) * 0.65,
          )
        : 45;
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.near = 5;
      sun.shadow.camera.far = 200;
      sun.shadow.camera.left = -halfSpan;
      sun.shadow.camera.right = halfSpan;
      sun.shadow.camera.top = halfSpan;
      sun.shadow.camera.bottom = -halfSpan;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.03;
      sun.shadow.camera.updateProjectionMatrix();
    }
    sun.matrixAutoUpdate = false;
    sun.updateMatrix();
    scene.add(sun);

    const hemi = new THREE.HemisphereLight(
      0xe2e8f0,
      isShowcase ? 0x263244 : 0x334155,
      sceneDesc.lighting.ambientIntensity,
    );
    hemi.matrixAutoUpdate = false;
    hemi.updateMatrix();
    scene.add(hemi);

    let parseMs = 0;
    const uploadStart = performance.now();

    const texParseStart = performance.now();
    const textureMap = await this.loadTextures(sceneDesc.textures);
    parseMs += performance.now() - texParseStart;

    const materialMap = new Map<string, THREE.MeshStandardMaterial>();
    for (const matDesc of sceneDesc.materials) {
      const color = new THREE.Color().setRGB(
        matDesc.baseColor[0],
        matDesc.baseColor[1],
        matDesc.baseColor[2],
      );
      const map = matDesc.albedoTextureId
        ? textureMap.get(matDesc.albedoTextureId) ?? null
        : null;
      const normalMap = matDesc.normalTextureId
        ? textureMap.get(matDesc.normalTextureId) ?? null
        : null;

      if (matDesc.uvScale) {
        const [u, v] = matDesc.uvScale;
        map?.repeat.set(u, v);
        normalMap?.repeat.set(u, v);
      }

      const mat = new THREE.MeshStandardMaterial({
        color,
        metalness: matDesc.metalness,
        roughness: matDesc.roughness,
        map,
        normalMap,
        ...(matDesc.emissive
          ? {
              emissive: new THREE.Color().setRGB(
                matDesc.emissive[0],
                matDesc.emissive[1],
                matDesc.emissive[2],
              ),
              emissiveIntensity: 1.0,
            }
          : {}),
      });
      materialMap.set(matDesc.id, mat);
      this.materials.push(mat);
    }

    const geometryMap = new Map<string, THREE.BufferGeometry>();

    const hasGlb = sceneDesc.meshes.some((m) => m.kind === 'glb');
    let gltfLoader: GLTFLoader | null = null;
    if (hasGlb) {
      await MeshoptDecoder.ready;
      gltfLoader = new GLTFLoader();
      gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    }

    for (const meshSrc of sceneDesc.meshes) {
      if (meshSrc.kind === 'procedural') {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute(
          'position',
          new THREE.BufferAttribute(meshSrc.geometry.positions, 3),
        );
        geom.setAttribute(
          'normal',
          new THREE.BufferAttribute(meshSrc.geometry.normals, 3),
        );
        geom.setAttribute(
          'uv',
          new THREE.BufferAttribute(meshSrc.geometry.uvs, 2),
        );
        geom.setIndex(new THREE.BufferAttribute(meshSrc.geometry.indices, 1));
        geometryMap.set(meshSrc.id, geom);
        this.geometries.push(geom);
      } else {
        const t0 = performance.now();
        const geom = await this.parseGlbGeometry(gltfLoader!, meshSrc);
        parseMs += performance.now() - t0;
        geometryMap.set(meshSrc.id, geom);
        this.geometries.push(geom);
      }
    }

    for (const batch of sceneDesc.batches) {
      const geom = geometryMap.get(batch.meshId);
      const mat = materialMap.get(batch.materialId);
      if (!geom || !mat) {
        throw new Error(`Missing geometry or material for batch "${batch.meshId}"`);
      }

      const instanced = new THREE.InstancedMesh(geom, mat, batch.count);
      instanced.instanceMatrix.array.set(batch.matrices);
      instanced.instanceMatrix.needsUpdate = true;
      instanced.computeBoundingSphere();
      if (isShowcase) {
        instanced.castShadow = Boolean(batch.castShadow);
        instanced.receiveShadow = Boolean(batch.receiveShadow);
      }
      instanced.matrixAutoUpdate = false;
      instanced.updateMatrix();
      scene.add(instanced);
    }

    this.forkliftMesh = null;
    for (const batch of sceneDesc.dynamicBatches ?? []) {
      const geom = geometryMap.get(batch.meshId);
      const mat = materialMap.get(batch.materialId);
      if (!geom || !mat) {
        throw new Error(`Missing geometry or material for dynamic batch "${batch.meshId}"`);
      }

      const instanced = new THREE.InstancedMesh(geom, mat, batch.count);
      instanced.instanceMatrix.array.set(batch.matrices);
      instanced.instanceMatrix.needsUpdate = true;
      instanced.frustumCulled = false;
      if (isShowcase) {
        instanced.castShadow = Boolean(batch.castShadow);
        instanced.receiveShadow = Boolean(batch.receiveShadow);
      }
      instanced.matrixAutoUpdate = false;
      instanced.updateMatrix();
      scene.add(instanced);
      if (batch.meshId === 'forklift' || !this.forkliftMesh) {
        this.forkliftMesh = instanced;
      }
    }

    this.floodPass?.dispose();
    this.floodPass = null;
    if (sceneDesc.flood && this.backend === 'webgpu') {
      const floodPass = new ThreeFloodPass(
        sceneDesc.flood,
        this.shaderMode,
        sceneDesc.visualPreset,
      );
      floodPass.mesh.visible = this.mode === 'flood-stress';
      scene.add(floodPass.mesh);
      this.floodPass = floodPass;
    }

    scene.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;

    const uploadMs = Math.max(0, performance.now() - uploadStart - parseMs);

    const compileStart = performance.now();
    await this.renderer.compileAsync(scene, camera);
    if (this.floodPass) {
      await this.floodPass.compileAsync(this.renderer);
    }
    const compileMs = performance.now() - compileStart;

    this.scene = scene;
    this.camera = camera;

    return { parseMs, uploadMs, compileMs };
  }

  private async parseGlbGeometry(
    loader: GLTFLoader,
    meshSrc: Extract<MeshSource, { kind: 'glb' }>,
  ): Promise<THREE.BufferGeometry> {
    const gltf = await loader.parseAsync(meshSrc.bytes, '');
    let extracted: THREE.BufferGeometry | null = null;

    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!extracted && obj.geometry instanceof THREE.BufferGeometry) {
          const geom = obj.geometry;
          if (!obj.matrixWorld.equals(IDENTITY_MATRIX)) {
            ensureFloat32Attribute(geom, 'position');
            ensureFloat32Attribute(geom, 'normal');
            ensureFloat32Attribute(geom, 'uv');
            geom.applyMatrix4(obj.matrixWorld);
          }
          extracted = geom;
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && typeof m.dispose === 'function') {
            m.dispose();
          }
        }
      }
    });

    if (!extracted) {
      throw new Error(`No mesh geometry found in GLB "${meshSrc.id}"`);
    }
    return extracted;
  }

  setMode(mode: SceneMode): void {
    if (mode === 'flood-stress' && (this.backend !== 'webgpu' || !this.floodPass)) {
      throw new Error('Mode "flood-stress" requires WebGPU and a flood simulation scene descriptor');
    }
    this.mode = mode;
    if (this.floodPass) {
      this.floodPass.mesh.visible = mode === 'flood-stress';
    }
    this.lastGpuComputeMs = Number.NaN;
    this.lastGpuRenderMs = Number.NaN;
  }

  sync(state: SimulationState): void {
    if (state.cameraDirty && this.camera) {
      this.camera.position.set(
        state.cameraPosition[0] ?? 0,
        state.cameraPosition[1] ?? 0,
        state.cameraPosition[2] ?? 0,
      );
      this.camera.lookAt(
        state.cameraTarget[0] ?? 0,
        state.cameraTarget[1] ?? 0,
        state.cameraTarget[2] ?? 0,
      );
      this.camera.updateMatrix();
      this.camera.updateMatrixWorld(true);
    }

    if (
      state.forkliftsDirty &&
      this.forkliftMesh &&
      state.forkliftMatrices.length > 0
    ) {
      const target = this.forkliftMesh.instanceMatrix.array as Float32Array;
      const len = Math.min(target.length, state.forkliftMatrices.length);
      target.set(state.forkliftMatrices.subarray(0, len));
      this.forkliftMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.mode === 'flood-stress' && this.floodPass) {
      this.floodPass.update(
        state.dtS,
        state.timeS,
        state.forkliftObstacles,
        state.forkliftsDirty,
      );
    }
  }

  render(): void {
    if (!this.renderer || !this.scene || !this.camera) return;

    const runCompute = this.mode === 'flood-stress' && this.floodPass !== null;
    if (runCompute && this.floodPass) {
      this.floodPass.dispatch(this.renderer);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.timestampQueryEnabled) {
      if (runCompute && !this.computeTimestampPending) {
        this.computeTimestampPending = true;
        this.renderer
          .resolveTimestampsAsync(THREE.TimestampQuery.COMPUTE)
          .then((ms) => {
            if (!this.disposed && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) {
              this.lastGpuComputeMs = ms;
            }
          })
          .catch(() => {})
          .finally(() => {
            this.computeTimestampPending = false;
          });
      }

      if (!this.renderTimestampPending) {
        this.renderTimestampPending = true;
        this.renderer
          .resolveTimestampsAsync(THREE.TimestampQuery.RENDER)
          .then((ms) => {
            if (!this.disposed && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) {
              this.lastGpuRenderMs = ms;
            }
          })
          .catch(() => {})
          .finally(() => {
            this.renderTimestampPending = false;
          });
      }
    }
  }

  readTelemetry(out: FrameTelemetry): void {
    out.gpuComputeMs =
      this.mode === 'flood-stress' ? this.lastGpuComputeMs : Number.NaN;
    out.gpuSortMs = Number.NaN;
    out.gpuRenderMs = this.lastGpuRenderMs;

    if (!this.renderer) {
      out.drawCalls = Number.NaN;
      out.triangles = Number.NaN;
      out.activeGeometries = Number.NaN;
      out.activeTextures = Number.NaN;
      return;
    }

    const info = this.renderer.info;
    out.drawCalls = info.render.drawCalls;
    out.triangles = info.render.triangles;
    out.activeGeometries = info.memory.geometries;
    out.activeTextures = info.memory.textures;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.floodPass?.dispose();
    this.floodPass = null;
    this.forkliftMesh = null;
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
    this.lastGpuComputeMs = Number.NaN;
    this.lastGpuRenderMs = Number.NaN;

    for (const tex of this.textures) {
      const img = tex.image as unknown;
      if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
        img.close();
      }
      tex.dispose();
    }
    this.textures.length = 0;

    for (const geom of this.geometries) {
      geom.dispose();
    }
    this.geometries.length = 0;

    for (const mat of this.materials) {
      mat.dispose();
    }
    this.materials.length = 0;

    this.scene?.clear();
    this.scene = null;
    this.camera = null;

    if (this.renderer) {
      await this.renderer.dispose();
      this.renderer = null;
    }
  }
}

export function createThreeAdapter(): EngineAdapter {
  return new ThreeAdapter();
}
