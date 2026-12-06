import type { CameraDescriptor, SceneDescription } from './scene-description';

export type Backend = 'webgpu' | 'webgl2';
export type SceneMode = 'baseline' | 'operation' | 'flood-stress';
export type GeometryStrategy = 'static-mesh' | 'parametric' | 'hybrid-splat';
export type Compression = 'raw' | 'compressed';
export type ShaderMode = 'idiomatic' | 'shared-wgsl';
export type VisualPreset = 'baseline' | 'showcase';

export interface BenchmarkConfig {
  engine: string;
  backend: Backend;
  sceneMode: SceneMode;
  shaderMode: ShaderMode;
  visualPreset: VisualPreset;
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
  shaderMode: ShaderMode;
  visualPreset: VisualPreset;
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
  dtS: number;
  cameraPosition: Float32Array<ArrayBuffer>;
  cameraTarget: Float32Array<ArrayBuffer>;
  cameraDirty: boolean;
  forkliftMatrices: Float32Array<ArrayBuffer>;
  forkliftObstacles: Float32Array<ArrayBuffer>;
  forkliftsDirty: boolean;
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

export function createSimulationState(
  forkliftCount: number,
  initialCamera: CameraDescriptor,
): SimulationState {
  const count = Math.max(0, Math.floor(forkliftCount));
  return {
    frame: 0,
    timeS: 0,
    dtS: 0,
    cameraPosition: new Float32Array(initialCamera.position),
    cameraTarget: new Float32Array(initialCamera.target),
    cameraDirty: false,
    forkliftMatrices: new Float32Array(count * 16),
    forkliftObstacles: new Float32Array(count * 4),
    forkliftsDirty: false,
  };
}
