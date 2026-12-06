import type {
  AdapterCapabilities,
  BenchmarkConfig,
  FrameTelemetry,
} from './contract';
import type { SceneStats } from './scene-description';
import type { SummaryStats } from './stats';

export interface DatasetFileEntry {
  path: string;
  bytes: number;
  sha256: string;
}

export interface DatasetAssetEntry {
  id: string;
  source: string;
  license: string;
  params: Record<string, number | string>;
  vertices: number;
  triangles: number;
  files: {
    raw: DatasetFileEntry;
    compressed: DatasetFileEntry;
  };
}

export interface DatasetTextureEntry {
  id: string;
  source: string;
  license: string;
  colorSpace: 'srgb' | 'linear';
  width: number;
  height: number;
  files: {
    raw: DatasetFileEntry;
    compressed: DatasetFileEntry;
  };
}

export interface DatasetManifest {
  version: string;
  schemaVersion: number;
  assets: DatasetAssetEntry[];
  textures: DatasetTextureEntry[];
}

export interface GpuAdapterInfoReport {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

export interface BenchmarkReport {
  schemaVersion: 1;
  timestamp: string;
  config: BenchmarkConfig;
  adapter: {
    id: string;
    name: string;
    version: string;
    capabilities: AdapterCapabilities;
  };
  environment: {
    userAgent: string;
    platform: string;
    gpuAdapterInfo: GpuAdapterInfoReport | null;
    crossOriginIsolated: boolean;
    devicePixelRatio: number;
    canvas: {
      width: number;
      height: number;
    };
  };
  load: {
    adapterInitMs: number;
    fetchMs: number;
    sceneBuildMs: number;
    parseMs: number;
    uploadMs: number;
    compileMs: number;
    ttffMs: number;
  };
  scene: SceneStats;
  memory: {
    jsHeapAfterLoadBytes: number | null;
    jsHeapAfterMeasureBytes: number | null;
    uaSpecificMemoryBytes: number | null;
  };
  summary: {
    frameInterval: SummaryStats;
    cpuFrame: SummaryStats;
    gpuCompute: SummaryStats;
    gpuRender: SummaryStats;
  };
  engineCounters: FrameTelemetry;
  series: {
    frameIntervalMs: number[];
    cpuFrameMs: number[];
  };
  externalRequests: string[];
}

export function reportToJson(report: BenchmarkReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function reportFilename(report: BenchmarkReport): string {
  const isoSafe = report.timestamp.replace(/[:.]/g, '-');
  const compTag =
    report.config.geometryStrategy === 'static-mesh'
      ? `-${report.config.compression}`
      : '';
  const visualTag =
    report.config.visualPreset === 'showcase' ? '-showcase' : '';
  return `ltb-${report.adapter.id}-${report.adapter.capabilities.backend}-${report.config.sceneMode}${visualTag}-${report.config.geometryStrategy}${compTag}-${isoSafe}.json`;
}
