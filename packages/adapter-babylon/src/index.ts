import {
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  Engine,
  EngineInstrumentation,
  FreeCamera,
  HemisphericLight,
  KhronosTextureContainer2,
  LoadAssetContainerAsync,
  Mesh,
  MeshoptCompression,
  PBRMetallicRoughnessMaterial,
  RawCubeTexture,
  Scene,
  SceneInstrumentation,
  ShadowGenerator,
  Texture,
  Vector3,
  VertexData,
  WebGPUEngine,
  type AbstractEngine,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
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
  SimulationState,
  TextureSource,
} from '@ltb/core';
import { BabylonFloodPass } from './flood-pass.js';

async function detectTimestampQuery(backend: Backend): Promise<boolean> {
  if (backend !== 'webgpu') return false;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return adapter?.features.has('timestamp-query') ?? false;
  } catch {
    return false;
  }
}

/**
 * Generates an offline procedural industrial studio cubemap (64x64x6 RGBA)
 * for metallic PBR IBL reflections with zero external network requests.
 */
function createProceduralWarehouseEnvTexture(scene: Scene): RawCubeTexture {
  const size = 64;
  const faces: Uint8Array[] = [];

  // Face order: +X, -X, +Y (ceiling/skylights), -Y (floor bounce), +Z, -Z
  for (let face = 0; face < 6; face++) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = y / (size - 1); // 0 = top, 1 = bottom
      for (let x = 0; x < size; x++) {
        const u = x / (size - 1);
        let r: number;
        let g: number;
        let b: number;

        if (face === 2) {
          // +Y: bright industrial ceiling with skylight strips
          const strip =
            Math.abs(((u * 4) % 1) - 0.5) < 0.22 &&
            Math.abs(v - 0.5) < 0.38;
          if (strip) {
            r = 1.0;
            g = 0.98;
            b = 0.95;
          } else {
            r = 0.42;
            g = 0.5;
            b = 0.62;
          }
        } else if (face === 3) {
          // -Y: warm concrete floor bounce
          r = 0.24;
          g = 0.23;
          b = 0.22;
        } else {
          // Side walls: smooth top-to-bottom industrial twilight gradient + clerestory band
          const sky = Math.max(0, 1 - v);
          r = 0.16 + sky * 0.45;
          g = 0.2 + sky * 0.5;
          b = 0.26 + sky * 0.58;
          if (v > 0.18 && v < 0.32) {
            r = Math.min(1, r + 0.35);
            g = Math.min(1, g + 0.36);
            b = Math.min(1, b + 0.38);
          }
        }

        const idx = (y * size + x) * 4;
        data[idx + 0] = Math.round(Math.min(1, Math.max(0, r)) * 255);
        data[idx + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
        data[idx + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
        data[idx + 3] = 255;
      }
    }
    faces.push(data);
  }

  return new RawCubeTexture(
    scene,
    faces,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    Constants.TEXTURETYPE_UNSIGNED_BYTE,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
}

export class BabylonAdapter implements EngineAdapter {
  readonly id = 'babylon';
  readonly name = 'Babylon.js';
  readonly version = Engine.Version;

  private engine: AbstractEngine | null = null;
  private webgpuEngine: WebGPUEngine | null = null;
  private scene: Scene | null = null;
  private camera: FreeCamera | null = null;
  private instrumentation: SceneInstrumentation | null = null;
  private engineInstrumentation: EngineInstrumentation | null = null;
  private snapshotRenderingRequested = false;
  private backend: Backend = 'webgpu';
  private mode: SceneMode = 'baseline';
  private timestampQueryEnabled = false;
  private forkliftMesh: Mesh | null = null;
  private forkliftMatrixBuffer: Float32Array | null = null;
  private floodPass: BabylonFloodPass | null = null;
  private envTexture: RawCubeTexture | null = null;
  private shadowGenerator: ShadowGenerator | null = null;
  private readonly cameraTargetTmp = new Vector3();

  async init(
    canvas: HTMLCanvasElement,
    opts: AdapterInitOptions,
  ): Promise<AdapterCapabilities> {
    this.backend = opts.backend;
    this.timestampQueryEnabled = false;

    // Ensure Meshopt and KTX2 decoders never fall back to Babylon CDN
    MeshoptCompression.Configuration.decoder.url =
      '/vendor/babylon/meshopt/meshopt_decoder.js';

    KhronosTextureContainer2.URLConfig = {
      jsDecoderModule: '/vendor/babylon/ktx2/babylon.ktx2Decoder.js',
      wasmUASTCToASTC: '/vendor/babylon/ktx2/uastc_astc.wasm',
      wasmUASTCToBC7: '/vendor/babylon/ktx2/uastc_bc7.wasm',
      wasmUASTCToRGBA_UNORM: '/vendor/babylon/ktx2/uastc_rgba8_unorm_v2.wasm',
      wasmUASTCToRGBA_SRGB: '/vendor/babylon/ktx2/uastc_rgba8_srgb_v2.wasm',
      wasmUASTCToR8_UNORM: '/vendor/babylon/ktx2/uastc_r8_unorm.wasm',
      wasmUASTCToRG8_UNORM: '/vendor/babylon/ktx2/uastc_rg8_unorm.wasm',
      jsMSCTranscoder: '/vendor/babylon/ktx2/msc_basis_transcoder.js',
      wasmMSCTranscoder: '/vendor/babylon/ktx2/msc_basis_transcoder.wasm',
      wasmZSTDDecoder: '/vendor/babylon/ktx2/zstddec.wasm',
    };

    this.snapshotRenderingRequested =
      opts.backend === 'webgpu' && Boolean(opts.engineOptions.snapshotRendering);

    if (opts.backend === 'webgpu') {
      const gpuEngine = new WebGPUEngine(canvas, {
        antialias: false,
        adaptToDeviceRatio: false,
        deviceDescriptor: {
          requiredFeatures: ['timestamp-query'],
        },
      });
      await gpuEngine.initAsync(
        {
          jsPath: '/vendor/babylon/glslang/glslang.js',
          wasmPath: '/vendor/babylon/glslang/glslang.wasm',
        },
        {
          jsPath: '/vendor/babylon/twgsl/twgsl.js',
          wasmPath: '/vendor/babylon/twgsl/twgsl.wasm',
        },
      );
      gpuEngine.setSize(opts.width, opts.height);

      const timerSupported = Boolean(gpuEngine.getCaps().timerQuery);
      if (timerSupported) {
        gpuEngine.enableGPUTimingMeasurements = true;
        const engineInst = new EngineInstrumentation(gpuEngine);
        engineInst.captureGPUFrameTime = true;
        this.engineInstrumentation = engineInst;
      }
      this.timestampQueryEnabled = timerSupported;

      this.engine = gpuEngine;
      this.webgpuEngine = gpuEngine;
    } else {
      const glEngine = new Engine(canvas, false, {
        adaptToDeviceRatio: false,
      });
      glEngine.setSize(opts.width, opts.height);
      this.engine = glEngine;
      this.webgpuEngine = null;
      this.timestampQueryEnabled = await detectTimestampQuery(opts.backend);
    }

    return {
      backend: opts.backend,
      timestampQuery: this.timestampQueryEnabled,
      compute: opts.backend === 'webgpu',
      splats: false,
    };
  }

  private loadTextureFromSource(
    scene: Scene,
    src: TextureSource,
    blobUrls: string[],
  ): { texture: Texture; ready: Promise<void> } {
    const mime = src.format === 'ktx2' ? 'application/octet-stream' : 'image/png';
    const ext = src.format === 'ktx2' ? '.ktx2' : '.png';
    const blobUrl = URL.createObjectURL(new Blob([src.bytes], { type: mime }));
    blobUrls.push(blobUrl);

    let resolveReady!: () => void;
    let rejectReady!: (err: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    const tex = new Texture(
      blobUrl,
      scene,
      false, // noMipmap
      false, // invertY (glTF top-left origin)
      Texture.TRILINEAR_SAMPLINGMODE,
      () => resolveReady(),
      (message, exception) => {
        rejectReady(
          exception instanceof Error
            ? exception
            : new Error(message || `Failed to load texture "${src.id}"`),
        );
      },
      null,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      ext,
    );

    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.gammaSpace = src.colorSpace === 'srgb';

    return { texture: tex, ready };
  }

  async loadScene(sceneDesc: SceneDescription): Promise<LoadMetrics> {
    if (!this.engine) {
      throw new Error('BabylonAdapter.init() must be called before loadScene()');
    }

    const isShowcase = sceneDesc.visualPreset === 'showcase';
    const scene = new Scene(this.engine);
    // Mandatory parity with @ltb/core right-handed Y-up coordinate system
    scene.useRightHandedSystem = true;
    scene.clearColor = isShowcase
      ? new Color4(0.086, 0.125, 0.2, 1)
      : new Color4(0.059, 0.09, 0.165, 1);
    scene.skipPointerMovePicking = true;

    this.envTexture?.dispose();
    this.envTexture = null;
    this.shadowGenerator?.dispose();
    this.shadowGenerator = null;

    if (isShowcase) {
      scene.fogMode = Scene.FOGMODE_EXP2;
      scene.fogColor = new Color3(0.086, 0.125, 0.2);
      scene.fogDensity = 0.0042;
      const envTex = createProceduralWarehouseEnvTexture(scene);
      scene.environmentTexture = envTex;
      scene.environmentIntensity = 1.15;
      this.envTexture = envTex;
    }

    const camDesc = sceneDesc.camera;
    const camera = new FreeCamera(
      'benchmark-camera',
      new Vector3(camDesc.position[0], camDesc.position[1], camDesc.position[2]),
      scene,
    );
    camera.fov = (camDesc.fovYDeg * Math.PI) / 180;
    camera.minZ = camDesc.near;
    camera.maxZ = camDesc.far;
    camera.setTarget(
      new Vector3(camDesc.target[0], camDesc.target[1], camDesc.target[2]),
    );
    scene.activeCamera = camera;

    const [sx, sy, sz] = sceneDesc.lighting.sunDirection;
    const sunDir = new Vector3(-sx, -sy, -sz).normalize();
    const sun = new DirectionalLight('sun', sunDir, scene);
    sun.intensity = sceneDesc.lighting.sunIntensity;
    if (isShowcase) {
      const refBounds = sceneDesc.batches[0]?.bounds;
      const centerX = refBounds ? (refBounds.min[0] + refBounds.max[0]) / 2 : 0;
      const centerZ = refBounds ? (refBounds.min[2] + refBounds.max[2]) / 2 : 0;
      sun.diffuse = new Color3(1.0, 0.96, 0.9);
      sun.position = new Vector3(centerX + sx * 70, sy * 70, centerZ + sz * 70);
      sun.autoCalcShadowZBounds = true;
      const sg = new ShadowGenerator(2048, sun);
      sg.usePercentageCloserFiltering = true;
      sg.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
      sg.bias = 0.0005;
      sg.normalBias = 0.02;
      this.shadowGenerator = sg;
    }

    const hemi = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
    hemi.intensity = sceneDesc.lighting.ambientIntensity;
    hemi.diffuse = new Color3(0.88, 0.91, 0.96);
    hemi.groundColor = isShowcase
      ? new Color3(0.15, 0.2, 0.27)
      : new Color3(0.2, 0.25, 0.33);

    const blobUrls: string[] = [];
    const textureMap = new Map<string, Texture>();
    const texturePromises: Promise<void>[] = [];

    for (const texSrc of sceneDesc.textures) {
      const { texture, ready } = this.loadTextureFromSource(
        scene,
        texSrc,
        blobUrls,
      );
      textureMap.set(texSrc.id, texture);
      texturePromises.push(ready);
    }

    const materialMap = new Map<string, PBRMetallicRoughnessMaterial>();
    for (const matDesc of sceneDesc.materials) {
      const mat = new PBRMetallicRoughnessMaterial(matDesc.id, scene);
      mat.baseColor = new Color3(
        matDesc.baseColor[0],
        matDesc.baseColor[1],
        matDesc.baseColor[2],
      );
      mat.metallic = matDesc.metalness;
      mat.roughness = matDesc.roughness;
      if (matDesc.emissive) {
        mat.emissiveColor = new Color3(
          matDesc.emissive[0],
          matDesc.emissive[1],
          matDesc.emissive[2],
        );
      }

      const baseTex = matDesc.albedoTextureId
        ? textureMap.get(matDesc.albedoTextureId) ?? null
        : null;
      const normTex = matDesc.normalTextureId
        ? textureMap.get(matDesc.normalTextureId) ?? null
        : null;

      if (matDesc.uvScale) {
        const [u, v] = matDesc.uvScale;
        if (baseTex) {
          baseTex.uScale = u;
          baseTex.vScale = v;
        }
        if (normTex) {
          normTex.uScale = u;
          normTex.vScale = v;
        }
      }

      if (baseTex) mat.baseTexture = baseTex;
      if (normTex) mat.normalTexture = normTex;

      materialMap.set(matDesc.id, mat);
    }

    let parseMs = 0;
    const uploadStart = performance.now();
    const vertexDataByMeshId = new Map<string, VertexData>();

    if (texturePromises.length > 0) {
      const texStart = performance.now();
      await Promise.all(texturePromises);
      parseMs += performance.now() - texStart;
    }

    for (const meshSrc of sceneDesc.meshes) {
      if (meshSrc.kind === 'procedural') {
        const vd = new VertexData();
        vd.positions = meshSrc.geometry.positions;
        vd.normals = meshSrc.geometry.normals;
        vd.uvs = meshSrc.geometry.uvs;
        vd.indices = meshSrc.geometry.indices;
        vertexDataByMeshId.set(meshSrc.id, vd);
      } else {
        const t0 = performance.now();
        const vd = await this.parseGlbVertexData(scene, meshSrc);
        parseMs += performance.now() - t0;
        vertexDataByMeshId.set(meshSrc.id, vd);
      }
    }

    for (const batch of sceneDesc.batches) {
      const vd = vertexDataByMeshId.get(batch.meshId);
      const mat = materialMap.get(batch.materialId);
      if (!vd || !mat) {
        throw new Error(`Missing vertex data or material for batch "${batch.meshId}"`);
      }

      const mesh = new Mesh(batch.meshId, scene);
      vd.applyToMesh(mesh, false);
      mesh.material = mat;
      mesh.thinInstanceSetBuffer('matrix', batch.matrices, 16, true);
      mesh.thinInstanceRefreshBoundingInfo(true);
      if (isShowcase) {
        mesh.receiveShadows = Boolean(batch.receiveShadow);
        if (batch.castShadow && this.shadowGenerator) {
          this.shadowGenerator.addShadowCaster(mesh, false);
        }
      }
      mesh.freezeWorldMatrix();
    }

    this.forkliftMesh = null;
    this.forkliftMatrixBuffer = null;
    for (const batch of sceneDesc.dynamicBatches ?? []) {
      const vd = vertexDataByMeshId.get(batch.meshId);
      const mat = materialMap.get(batch.materialId);
      if (!vd || !mat) {
        throw new Error(`Missing vertex data or material for dynamic batch "${batch.meshId}"`);
      }

      const mesh = new Mesh(batch.meshId, scene);
      vd.applyToMesh(mesh, false);
      mesh.material = mat;
      const matrixBuf = new Float32Array(batch.matrices);
      mesh.thinInstanceSetBuffer('matrix', matrixBuf, 16, false);
      mesh.thinInstanceRefreshBoundingInfo(true);
      mesh.alwaysSelectAsActiveMesh = true;
      if (isShowcase) {
        mesh.receiveShadows = Boolean(batch.receiveShadow);
        if (batch.castShadow && this.shadowGenerator) {
          this.shadowGenerator.addShadowCaster(mesh, false);
        }
      }
      mesh.freezeWorldMatrix();
      if (batch.meshId === 'forklift' || !this.forkliftMesh) {
        this.forkliftMesh = mesh;
        this.forkliftMatrixBuffer = matrixBuf;
      }
    }

    this.floodPass?.dispose();
    this.floodPass = null;
    if (sceneDesc.flood && this.webgpuEngine) {
      const floodPass = new BabylonFloodPass(
        this.webgpuEngine,
        scene,
        sceneDesc.flood,
        sceneDesc.visualPreset,
      );
      // Keep enabled during whenReadyAsync() so WGSL particle material compiles during compileMs
      floodPass.setEnabled(true);
      this.floodPass = floodPass;
    }

    for (const mat of materialMap.values()) {
      mat.freeze();
    }

    const uploadMs = Math.max(0, performance.now() - uploadStart - parseMs);

    const compileStart = performance.now();
    await scene.whenReadyAsync();
    if (this.floodPass) {
      await this.floodPass.warmupAsync();
      this.floodPass.setEnabled(this.mode === 'flood-stress');
    }
    const compileMs = performance.now() - compileStart;

    for (const url of blobUrls) {
      URL.revokeObjectURL(url);
    }

    scene.freezeActiveMeshes();

    if (this.webgpuEngine && this.snapshotRenderingRequested) {
      this.webgpuEngine.snapshotRendering = true;
    }

    const instrumentation = new SceneInstrumentation(scene);
    instrumentation.captureFrameTime = false;

    this.scene = scene;
    this.camera = camera;
    this.instrumentation = instrumentation;

    return { parseMs, uploadMs, compileMs };
  }

  private async parseGlbVertexData(
    scene: Scene,
    meshSrc: Extract<MeshSource, { kind: 'glb' }>,
  ): Promise<VertexData> {
    const container = await LoadAssetContainerAsync(
      new Uint8Array(meshSrc.bytes),
      scene,
      { pluginExtension: '.glb' },
    );

    try {
      const sourceMesh = container.meshes.find(
        (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
      );
      if (!sourceMesh) {
        throw new Error(`No mesh geometry found in GLB "${meshSrc.id}"`);
      }

      // forceCopy=true decodes normalized Int16 attributes (KHR_mesh_quantization) into Float32
      const vd = VertexData.ExtractFromMesh(sourceMesh, false, true);
      const worldMatrix = sourceMesh.computeWorldMatrix(true);
      if (!worldMatrix.isIdentity()) {
        vd.transform(worldMatrix);
      }
      return vd;
    } finally {
      container.dispose();
    }
  }

  setMode(mode: SceneMode): void {
    if (
      mode === 'flood-stress' &&
      (this.backend !== 'webgpu' || !this.webgpuEngine || !this.floodPass)
    ) {
      throw new Error(
        'Mode "flood-stress" requires WebGPU and a flood simulation scene descriptor',
      );
    }
    this.mode = mode;
    if (this.scene) {
      this.scene.unfreezeActiveMeshes();
    }
    this.floodPass?.setEnabled(mode === 'flood-stress');
    if (this.scene) {
      this.scene.freezeActiveMeshes();
    }
  }

  sync(state: SimulationState): void {
    if (state.cameraDirty && this.camera) {
      this.camera.position.set(
        state.cameraPosition[0] ?? 0,
        state.cameraPosition[1] ?? 0,
        state.cameraPosition[2] ?? 0,
      );
      this.cameraTargetTmp.set(
        state.cameraTarget[0] ?? 0,
        state.cameraTarget[1] ?? 0,
        state.cameraTarget[2] ?? 0,
      );
      this.camera.setTarget(this.cameraTargetTmp);
    }

    if (
      state.forkliftsDirty &&
      this.forkliftMesh &&
      this.forkliftMatrixBuffer &&
      state.forkliftMatrices.length > 0
    ) {
      const len = Math.min(
        this.forkliftMatrixBuffer.length,
        state.forkliftMatrices.length,
      );
      this.forkliftMatrixBuffer.set(state.forkliftMatrices.subarray(0, len));
      this.forkliftMesh.thinInstanceBufferUpdated('matrix');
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
    if (this.engine && this.scene) {
      this.engine.beginFrame();
      if (this.mode === 'flood-stress' && this.floodPass) {
        this.floodPass.dispatch();
      }
      this.scene.render();
      this.engine.endFrame();
    }
  }

  readTelemetry(out: FrameTelemetry): void {
    const gpuComputeMs =
      this.mode === 'flood-stress' &&
      this.floodPass &&
      this.timestampQueryEnabled
        ? this.floodPass.getGpuComputeMs()
        : Number.NaN;
    out.gpuComputeMs = gpuComputeMs;
    out.gpuSortMs = Number.NaN;

    if (
      this.timestampQueryEnabled &&
      this.engineInstrumentation &&
      this.engineInstrumentation.gpuFrameTimeCounter.count > 0
    ) {
      const totalGpuMs =
        this.engineInstrumentation.gpuFrameTimeCounter.current * 1e-6;
      out.gpuRenderMs = Number.isFinite(gpuComputeMs)
        ? Math.max(0, totalGpuMs - gpuComputeMs)
        : totalGpuMs;
    } else {
      out.gpuRenderMs = Number.NaN;
    }

    if (!this.scene || !this.engine || !this.instrumentation) {
      out.drawCalls = Number.NaN;
      out.triangles = Number.NaN;
      out.activeGeometries = Number.NaN;
      out.activeTextures = Number.NaN;
      return;
    }

    out.drawCalls = this.instrumentation.drawCallsCounter.current;
    // Note: @ltb/core's SceneDescription.stats.triangles is the authoritative ground truth.
    out.triangles = this.scene.getActiveIndices() / 3;
    out.activeGeometries = this.scene.geometries.length;
    out.activeTextures = this.engine.getLoadedTexturesCache().length;
  }

  async dispose(): Promise<void> {
    this.floodPass?.dispose();
    this.floodPass = null;
    this.forkliftMesh = null;
    this.forkliftMatrixBuffer = null;
    this.shadowGenerator?.dispose();
    this.shadowGenerator = null;
    this.envTexture?.dispose();
    this.envTexture = null;

    this.engineInstrumentation?.dispose();
    this.engineInstrumentation = null;

    this.instrumentation?.dispose();
    this.instrumentation = null;

    this.scene?.dispose();
    this.scene = null;
    this.camera = null;

    this.engine?.dispose();
    this.engine = null;
    this.webgpuEngine = null;
    this.timestampQueryEnabled = false;
  }
}

export function createBabylonAdapter(): EngineAdapter {
  return new BabylonAdapter();
}
