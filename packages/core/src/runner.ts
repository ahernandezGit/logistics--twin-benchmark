import { buildProceduralMeshSources, buildSceneDescription } from './build-scene';
import {
  createFrameTelemetry,
  createSimulationState,
  type AdapterFactory,
  type BenchmarkConfig,
} from './contract';
import {
  collectExternalRequests,
  fetchDatasetAssets,
  nextAnimationFrame,
  queryGpuAdapterInfo,
  sampleJsHeapBytes,
  sampleUaSpecificMemoryBytes,
} from './env-helpers';
import { createFloodSimulation } from './flood-sim';
import { buildFloor } from './geometry';
import { generateWarehouseLayout } from './layout';
import type { BenchmarkReport } from './report';
import type {
  FloodSimulationDescriptor,
  MeshSource,
  TextureSource,
} from './scene-description';
import { createWarehouseSimulation, stepWarehouseSimulation } from './simulation';
import { RingBuffer, summarize } from './stats';

export type BenchmarkPhase =
  | 'init'
  | 'load'
  | 'warmup'
  | 'measure'
  | 'memory'
  | 'done'
  | 'error';

export interface BenchmarkHooks {
  onStatus?: (phase: BenchmarkPhase, detail?: string) => void;
  onFrame?: (intervalMs: number, cpuMs: number) => void;
}

const FIXED_SIM_DT = 1 / 60;

export async function runBenchmark(
  config: BenchmarkConfig,
  factory: AdapterFactory,
  canvas: HTMLCanvasElement,
  hooks?: BenchmarkHooks,
): Promise<BenchmarkReport> {
  if (config.geometryStrategy === 'hybrid-splat') {
    throw new Error('hybrid-splat strategy is planned for v0.3');
  }
  if (config.sceneMode === 'flood-stress' && config.backend !== 'webgpu') {
    throw new Error('Mode "flood-stress" requires WebGPU Compute Shaders');
  }

  const adapter = factory();
  let disposed = false;

  try {
    hooks?.onStatus?.('init', `${adapter.name} (${config.backend})`);
    performance.mark('ltb:load-start');
    const loadStartMs = performance.now();

    // Fixed physical canvas dimensions (DPR 1 enforced by adapters)
    canvas.width = config.width;
    canvas.height = config.height;
    canvas.style.width = `${config.width}px`;
    canvas.style.height = `${config.height}px`;

    const initStart = performance.now();
    const capabilities = await adapter.init(canvas, {
      backend: config.backend,
      width: config.width,
      height: config.height,
      shaderMode: config.shaderMode,
      visualPreset: config.visualPreset,
      engineOptions: config.engineOptions,
    });
    const adapterInitMs = performance.now() - initStart;

    hooks?.onStatus?.('load', 'Building scene & compiling shaders');

    const buildStart = performance.now();
    const layout = generateWarehouseLayout({
      rackCount: config.rackCount,
      seed: config.seed,
    });

    const activeForklifts =
      config.sceneMode === 'baseline' ? 0 : Math.max(0, config.forkliftCount);
    const sim = createWarehouseSimulation(layout, activeForklifts, config.seed);
    const simState = createSimulationState(activeForklifts, layout.camera);
    // Populate initial forklift transforms before scene upload
    stepWarehouseSimulation(sim, simState, 0, config.sceneMode);

    let flood: FloodSimulationDescriptor | undefined;
    if (config.sceneMode === 'flood-stress') {
      flood = createFloodSimulation(
        layout,
        Math.max(1, config.particleCount),
        Math.max(1, activeForklifts),
        config.seed,
      );
    }

    let fetchMs = 0;
    let meshSources: MeshSource[];
    let textures: TextureSource[] = [];
    if (config.geometryStrategy === 'static-mesh') {
      const fetchStart = performance.now();
      const fetched = await fetchDatasetAssets(config.compression);
      fetchMs = performance.now() - fetchStart;
      meshSources = [
        ...fetched.meshes,
        {
          id: 'floor',
          kind: 'procedural',
          geometry: buildFloor(layout.floorWidth, layout.floorDepth),
        },
      ];
      textures = fetched.textures;
    } else {
      meshSources = buildProceduralMeshSources(layout);
    }

    const sceneDesc = buildSceneDescription(
      config,
      layout,
      meshSources,
      textures,
      {
        forkliftCount: activeForklifts,
        forkliftMatrices: simState.forkliftMatrices,
        flood,
      },
    );
    const sceneBuildMs = performance.now() - buildStart - fetchMs;

    const loadMetrics = await adapter.loadScene(sceneDesc);
    adapter.setMode(config.sceneMode);

    const telemetry = createFrameTelemetry();

    // First post-load frame + wait for presentation rAF to close TTFF
    adapter.sync(simState);
    adapter.render();
    let lastTimestamp = await nextAnimationFrame();
    const ttffMs = performance.now() - loadStartMs;

    const jsHeapAfterLoadBytes = sampleJsHeapBytes();

    // Warmup phase
    if (config.warmupSeconds > 0) {
      hooks?.onStatus?.('warmup', `${config.warmupSeconds}s`);
      const warmupStart = lastTimestamp;
      const warmupDurationMs = config.warmupSeconds * 1000;
      while (lastTimestamp - warmupStart < warmupDurationMs) {
        lastTimestamp = await nextAnimationFrame();
        stepWarehouseSimulation(sim, simState, FIXED_SIM_DT, config.sceneMode);
        adapter.sync(simState);
        adapter.render();
      }
    }

    // Measurement phase (allocation-free hot loop)
    hooks?.onStatus?.('measure', `${config.measureSeconds}s`);
    const maxSamples = Math.max(4096, Math.ceil((config.measureSeconds + 2) * 1000));
    const frameIntervalRing = new RingBuffer(maxSamples);
    const cpuFrameRing = new RingBuffer(maxSamples);
    const gpuComputeRing = new RingBuffer(maxSamples);
    const gpuRenderRing = new RingBuffer(maxSamples);
    const scratch = new Float64Array(maxSamples);

    const measureStart = lastTimestamp;
    const measureDurationMs = config.measureSeconds * 1000;
    const notifyFrame = config.liveUi ? hooks?.onFrame : undefined;

    while (lastTimestamp - measureStart < measureDurationMs) {
      const now = await nextAnimationFrame();
      const intervalMs = now - lastTimestamp;
      lastTimestamp = now;

      const cpuStart = performance.now();
      stepWarehouseSimulation(sim, simState, FIXED_SIM_DT, config.sceneMode);
      adapter.sync(simState);
      adapter.render();
      const cpuMs = performance.now() - cpuStart;

      frameIntervalRing.push(intervalMs);
      cpuFrameRing.push(cpuMs);
      adapter.readTelemetry(telemetry);

      if (Number.isFinite(telemetry.gpuComputeMs)) {
        gpuComputeRing.push(telemetry.gpuComputeMs);
      }
      if (Number.isFinite(telemetry.gpuRenderMs)) {
        gpuRenderRing.push(telemetry.gpuRenderMs);
      }

      if (notifyFrame) {
        notifyFrame(intervalMs, cpuMs);
      }
    }

    const jsHeapAfterMeasureBytes = sampleJsHeapBytes();

    hooks?.onStatus?.('memory', 'Sampling memory & GPU adapter metadata');
    const uaSpecificMemoryBytes = await sampleUaSpecificMemoryBytes();
    const gpuAdapterInfo = await queryGpuAdapterInfo();

    await adapter.dispose();
    disposed = true;

    const intervalCount = frameIntervalRing.copyTo(scratch);
    const frameIntervalSummary = summarize(scratch, intervalCount, scratch);

    const cpuCount = cpuFrameRing.copyTo(scratch);
    const cpuFrameSummary = summarize(scratch, cpuCount, scratch);

    const gpuComputeCount = gpuComputeRing.copyTo(scratch);
    const gpuComputeSummary = summarize(scratch, gpuComputeCount, scratch);

    const gpuRenderCount = gpuRenderRing.copyTo(scratch);
    const gpuRenderSummary = summarize(scratch, gpuRenderCount, scratch);

    const report: BenchmarkReport = {
      schemaVersion: 1,
      timestamp: new Date().toISOString(),
      config: { ...config, engineOptions: { ...config.engineOptions } },
      adapter: {
        id: adapter.id,
        name: adapter.name,
        version: adapter.version,
        capabilities,
      },
      environment: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        gpuAdapterInfo,
        crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
        devicePixelRatio: globalThis.devicePixelRatio ?? 1,
        canvas: {
          width: config.width,
          height: config.height,
        },
      },
      load: {
        adapterInitMs,
        fetchMs,
        sceneBuildMs,
        parseMs: loadMetrics.parseMs,
        uploadMs: loadMetrics.uploadMs,
        compileMs: loadMetrics.compileMs,
        ttffMs,
      },
      scene: sceneDesc.stats,
      memory: {
        jsHeapAfterLoadBytes,
        jsHeapAfterMeasureBytes,
        uaSpecificMemoryBytes,
      },
      summary: {
        frameInterval: frameIntervalSummary,
        cpuFrame: cpuFrameSummary,
        gpuCompute: gpuComputeSummary,
        gpuRender: gpuRenderSummary,
      },
      engineCounters: { ...telemetry },
      series: {
        frameIntervalMs: frameIntervalRing.toArray(),
        cpuFrameMs: cpuFrameRing.toArray(),
      },
      externalRequests: collectExternalRequests(),
    };

    hooks?.onStatus?.('done');
    return report;
  } finally {
    if (!disposed) {
      await adapter.dispose().catch(() => {});
    }
  }
}
