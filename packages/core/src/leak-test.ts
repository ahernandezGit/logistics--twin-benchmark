import { buildProceduralMeshSources, buildSceneDescription } from './build-scene';
import {
  createFrameTelemetry,
  createSimulationState,
  type AdapterCapabilities,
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
import { buildFloor } from './geometry';
import { generateWarehouseLayout } from './layout';
import type { GpuAdapterInfoReport } from './report';
import type { MeshSource, SceneStats, TextureSource } from './scene-description';

export interface LeakCycleSample {
  cycle: number;
  initMs: number;
  loadMs: number;
  disposeMs: number;
  jsHeapBeforeDisposeBytes: number | null;
  jsHeapAfterDisposeBytes: number | null;
  activeGeometriesBeforeDispose: number;
  activeTexturesBeforeDispose: number;
  gcInvoked: boolean;
}

export type LeakStatus = 'pass' | 'warn' | 'inconclusive';

export interface LeakAnalysis {
  status: LeakStatus;
  baselineCycle: number | null;
  heapDeltaAfterDisposeBytes: number | null;
  heapSlopeBytesPerCycle: number | null;
  heapGrowthRatio: number | null;
  gcAvailable: boolean;
  externalRequests: string[];
}

export interface LeakTestReport {
  schemaVersion: 1;
  kind: 'leak-test';
  timestamp: string;
  cycles: number;
  config: BenchmarkConfig;
  adapter: {
    id: string;
    name: string;
    version: string;
    capabilities: AdapterCapabilities | null;
  };
  environment: {
    userAgent: string;
    platform: string;
    gpuAdapterInfo: GpuAdapterInfoReport | null;
    crossOriginIsolated: boolean;
  };
  scene: SceneStats;
  uaSpecificMemoryBeforeBytes: number | null;
  uaSpecificMemoryAfterBytes: number | null;
  samples: LeakCycleSample[];
  analysis: LeakAnalysis;
}

export interface LeakTestHooks {
  onCycle?: (sample: LeakCycleSample, totalCycles: number) => void;
}

const SLOPE_WARN_THRESHOLD_BYTES = 512 * 1024; // 512 KiB/cycle
const DELTA_WARN_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MiB total post-warmup growth

/**
 * Computes linear regression slope and total post-dispose heap delta,
 * skipping cycle 1 (cold JIT/pipeline baseline) when 3 or more cycles exist.
 */
export function analyzeLeakSamples(
  samples: readonly LeakCycleSample[],
  externalRequests: string[],
): LeakAnalysis {
  const gcAvailable = samples.some((s) => s.gcInvoked);
  const startIdx = samples.length >= 3 ? 1 : 0;

  const points: { cycle: number; heap: number }[] = [];
  for (let i = startIdx; i < samples.length; i++) {
    const sample = samples[i]!;
    if (
      sample.jsHeapAfterDisposeBytes !== null &&
      Number.isFinite(sample.jsHeapAfterDisposeBytes)
    ) {
      points.push({ cycle: sample.cycle, heap: sample.jsHeapAfterDisposeBytes });
    }
  }

  if (points.length < 2) {
    return {
      status: 'inconclusive',
      baselineCycle: points[0]?.cycle ?? null,
      heapDeltaAfterDisposeBytes: null,
      heapSlopeBytesPerCycle: null,
      heapGrowthRatio: null,
      gcAvailable,
      externalRequests,
    };
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const heapDeltaAfterDisposeBytes = last.heap - first.heap;
  const heapGrowthRatio = first.heap > 0 ? last.heap / first.heap : null;

  // Ordinary least squares slope over (cycle, heap)
  let sumX = 0;
  let sumY = 0;
  for (const pt of points) {
    sumX += pt.cycle;
    sumY += pt.heap;
  }
  const meanX = sumX / points.length;
  const meanY = sumY / points.length;

  let num = 0;
  let den = 0;
  for (const pt of points) {
    const dx = pt.cycle - meanX;
    num += dx * (pt.heap - meanY);
    den += dx * dx;
  }
  const heapSlopeBytesPerCycle = den > 0 ? num / den : 0;

  const status: LeakStatus =
    heapSlopeBytesPerCycle > SLOPE_WARN_THRESHOLD_BYTES ||
    heapDeltaAfterDisposeBytes > DELTA_WARN_THRESHOLD_BYTES
      ? 'warn'
      : 'pass';

  return {
    status,
    baselineCycle: first.cycle,
    heapDeltaAfterDisposeBytes,
    heapSlopeBytesPerCycle,
    heapGrowthRatio,
    gcAvailable,
    externalRequests,
  };
}

export async function runLeakTest(
  config: BenchmarkConfig,
  factory: AdapterFactory,
  canvas: HTMLCanvasElement,
  cycles = 10,
  hooks?: LeakTestHooks,
): Promise<LeakTestReport> {
  if (config.geometryStrategy === 'hybrid-splat') {
    throw new Error('hybrid-splat strategy is planned for v0.3');
  }

  const totalCycles = Math.max(2, Math.floor(cycles));
  const layout = generateWarehouseLayout({
    rackCount: config.rackCount,
    seed: config.seed,
  });

  let meshSources: MeshSource[];
  let textures: TextureSource[] = [];
  if (config.geometryStrategy === 'static-mesh') {
    const fetched = await fetchDatasetAssets(config.compression);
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

  const sceneDesc = buildSceneDescription(config, layout, meshSources, textures);
  const uaSpecificMemoryBeforeBytes = await sampleUaSpecificMemoryBytes();

  const samples: LeakCycleSample[] = [];
  const telemetry = createFrameTelemetry();
  const simState = createSimulationState(0, layout.camera);

  let adapterMeta: LeakTestReport['adapter'] = {
    id: config.engine,
    name: config.engine,
    version: 'unknown',
    capabilities: null,
  };

  for (let cycle = 1; cycle <= totalCycles; cycle++) {
    const adapter = factory();
    let disposed = false;

    try {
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
      const initMs = performance.now() - initStart;

      adapterMeta = {
        id: adapter.id,
        name: adapter.name,
        version: adapter.version,
        capabilities,
      };

      const loadStart = performance.now();
      await adapter.loadScene(sceneDesc);
      adapter.setMode('baseline');
      const loadMs = performance.now() - loadStart;

      for (let f = 0; f < 3; f++) {
        simState.frame++;
        simState.timeS += 1 / 60;
        adapter.sync(simState);
        adapter.render();
        await nextAnimationFrame();
      }

      adapter.readTelemetry(telemetry);
      const jsHeapBeforeDisposeBytes = sampleJsHeapBytes();

      const disposeStart = performance.now();
      await adapter.dispose();
      disposed = true;
      const disposeMs = performance.now() - disposeStart;

      const gcFn = (globalThis as { gc?: () => void }).gc;
      let gcInvoked = false;
      if (typeof gcFn === 'function') {
        gcFn();
        gcInvoked = true;
      }

      await nextAnimationFrame();
      await nextAnimationFrame();

      const jsHeapAfterDisposeBytes = sampleJsHeapBytes();

      const sample: LeakCycleSample = {
        cycle,
        initMs,
        loadMs,
        disposeMs,
        jsHeapBeforeDisposeBytes,
        jsHeapAfterDisposeBytes,
        activeGeometriesBeforeDispose: telemetry.activeGeometries,
        activeTexturesBeforeDispose: telemetry.activeTextures,
        gcInvoked,
      };
      samples.push(sample);
      hooks?.onCycle?.(sample, totalCycles);
    } finally {
      if (!disposed) {
        await adapter.dispose().catch(() => {});
      }
    }
  }

  const uaSpecificMemoryAfterBytes = await sampleUaSpecificMemoryBytes();
  const gpuAdapterInfo = await queryGpuAdapterInfo();
  const externalRequests = collectExternalRequests();

  return {
    schemaVersion: 1,
    kind: 'leak-test',
    timestamp: new Date().toISOString(),
    cycles: totalCycles,
    config: { ...config, engineOptions: { ...config.engineOptions } },
    adapter: adapterMeta,
    environment: {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      gpuAdapterInfo,
      crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
    },
    scene: sceneDesc.stats,
    uaSpecificMemoryBeforeBytes,
    uaSpecificMemoryAfterBytes,
    samples,
    analysis: analyzeLeakSamples(samples, externalRequests),
  };
}

export function leakReportToJson(report: LeakTestReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function leakReportFilename(report: LeakTestReport): string {
  const isoSafe = report.timestamp.replace(/[:.]/g, '-');
  const compTag =
    report.config.geometryStrategy === 'static-mesh'
      ? `-${report.config.compression}`
      : '';
  return `ltb-leak-${report.adapter.id}-${report.config.backend}-${report.config.geometryStrategy}${compTag}-${isoSafe}.json`;
}
