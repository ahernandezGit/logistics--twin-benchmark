import {
  Color3,
  Color4,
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
  Scene,
  SceneInstrumentation,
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

    const scene = new Scene(this.engine);
    // Mandatory parity with @ltb/core right-handed Y-up coordinate system
    scene.useRightHandedSystem = true;
    scene.clearColor = new Color4(0.059, 0.09, 0.165, 1);
    scene.skipPointerMovePicking = true;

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

    const hemi = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
    hemi.intensity = sceneDesc.lighting.ambientIntensity;
    hemi.diffuse = new Color3(0.88, 0.91, 0.96);
    hemi.groundColor = new Color3(0.2, 0.25, 0.33);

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
