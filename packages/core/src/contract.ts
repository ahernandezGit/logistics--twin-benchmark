import type { SceneDescription } from './scene-description';

export type Backend = 'webgpu' | 'webgl2';
export type SceneMode = 'baseline' | 'operation' | 'flood-stress'; // v0.1 implements 'baseline' only
export type GeometryStrategy = 'static-mesh' | 'parametric' | 'hybrid-splat'; // v0.1: first two
export type Compression = 'raw' | 'compressed'; // v0.1: 'raw' only

export interface BenchmarkConfig {
  engine: string;
  backend: Backend;
  geometryStrategy: GeometryStrategy;
  compression: Compression;
  rackCount: number;
  forkliftCount: number;
  particleCount: number;
  seed: number;
  width: number;
  height: number;
  warmupSeconds: number;
  measureSeconds: number;
  liveUi: boolean;
  engineOptions: Record<string, boolean>;
}

export interface AdapterCapabilities {
  backend: Backend;
  timestampQuery: boolean;
  compute: boolean;
  splats: boolean;
}

export interface AdapterInitOptions {
  backend: Backend;
  width: number;
  height: number;
  engineOptions: Record<string, boolean>;
}

export interface LoadMetrics {
  parseMs: number;
  uploadMs: number;
  compileMs: number;
}

export interface FrameTelemetry {
  gpuComputeMs: number;
  gpuSortMs: number;
  gpuRenderMs: number;
  drawCalls: number;
  triangles: number;
  activeGeometries: number;
  activeTextures: number;
}

export interface SimulationState {
  frame: number;
  timeS: number;
}

export interface EngineAdapter {
  readonly id: string;
  readonly name: string;
  readonly version: string;

  init(canvas: HTMLCanvasElement, opts: AdapterInitOptions): Promise<AdapterCapabilities>;
  loadScene(scene: SceneDescription): Promise<LoadMetrics>;
  setMode(mode: SceneMode): void;
  sync(state: SimulationState): void;
  render(): void;
  readTelemetry(out: FrameTelemetry): void;
  dispose(): Promise<void>;
}

export type AdapterFactory = () => EngineAdapter;

export function createFrameTelemetry(): FrameTelemetry {
  return {
    gpuComputeMs: Number.NaN,
    gpuSortMs: Number.NaN,
    gpuRenderMs: Number.NaN,
    drawCalls: Number.NaN,
    triangles: Number.NaN,
    activeGeometries: Number.NaN,
    activeTextures: Number.NaN,
  };
}
