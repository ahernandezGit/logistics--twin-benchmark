import * as THREE from 'three/webgpu';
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
  TextureSource,
} from '@ltb/core';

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
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];

  async init(
    canvas: HTMLCanvasElement,
    opts: AdapterInitOptions,
  ): Promise<AdapterCapabilities> {
    this.width = opts.width;
    this.height = opts.height;

    const renderer = new THREE.WebGPURenderer({
      canvas,
      antialias: false,
      forceWebGL: opts.backend === 'webgl2',
    });

    await renderer.init();
    renderer.setPixelRatio(1);
    renderer.setSize(opts.width, opts.height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    this.renderer = renderer;

    const timestampQuery = await detectTimestampQuery(opts.backend);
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

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a);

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
    const sun = new THREE.DirectionalLight(0xffffff, sceneDesc.lighting.sunIntensity);
    sun.position.set(sx * 100, sy * 100, sz * 100);
    sun.matrixAutoUpdate = false;
    sun.updateMatrix();
    scene.add(sun);

    const hemi = new THREE.HemisphereLight(
      0xe2e8f0,
      0x334155,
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
      instanced.matrixAutoUpdate = false;
      instanced.updateMatrix();
      scene.add(instanced);
    }

    scene.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;

    const uploadMs = Math.max(0, performance.now() - uploadStart - parseMs);

    const compileStart = performance.now();
    await this.renderer.compileAsync(scene, camera);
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
    if (mode !== 'baseline') {
      throw new Error(`Mode "${mode}" is not supported in v0.1`);
    }
  }

  sync(): void {
    // Baseline mode is static; nothing to update per frame.
  }

  render(): void {
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  readTelemetry(out: FrameTelemetry): void {
    out.gpuComputeMs = Number.NaN;
    out.gpuSortMs = Number.NaN;
    out.gpuRenderMs = Number.NaN;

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
