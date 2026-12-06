import { buildProceduralMeshSources, buildSceneDescription } from './build-scene';
import {
  createSimulationState,
  type AdapterFactory,
  type BenchmarkConfig,
} from './contract';
import { fetchDatasetAssets } from './env-helpers';
import { createFloodSimulation } from './flood-sim';
import { buildFloor } from './geometry';
import { generateWarehouseLayout } from './layout';
import { OrbitCameraController, attachCanvasOrbitControls } from './orbit-camera';
import type {
  FloodSimulationDescriptor,
  MeshSource,
  TextureSource,
} from './scene-description';
import { createWarehouseSimulation, stepWarehouseSimulation } from './simulation';

export interface ExploreHooks {
  onStatus?: (detail: string) => void;
  onFrame?: (intervalMs: number, cpuMs: number) => void;
}

export interface ExploreSessionHandle {
  stop(): Promise<void>;
  resetCamera(): void;
  isRunning(): boolean;
}

const FIXED_SIM_DT = 1 / 60;

export async function startExploreSession(
  config: BenchmarkConfig,
  factory: AdapterFactory,
  canvas: HTMLCanvasElement,
  hooks?: ExploreHooks,
): Promise<ExploreSessionHandle> {
  if (config.geometryStrategy === 'hybrid-splat') {
    throw new Error('hybrid-splat strategy is planned for v0.3');
  }
  if (config.sceneMode === 'flood-stress' && config.backend !== 'webgpu') {
    throw new Error('Mode "flood-stress" requires WebGPU Compute Shaders');
  }

  const adapter = factory();
  let running = false;
  let stopped = false;
  let rafId = 0;
  let detachControls: (() => void) | null = null;
  let orbitController: OrbitCameraController | null = null;

  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    running = false;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    detachControls?.();
    detachControls = null;
    await adapter.dispose();
  };

  try {
    hooks?.onStatus?.(`Init ${adapter.name} (${config.backend})`);

    canvas.width = config.width;
    canvas.height = config.height;
    canvas.style.width = `${config.width}px`;
    canvas.style.height = `${config.height}px`;

    await adapter.init(canvas, {
      backend: config.backend,
      width: config.width,
      height: config.height,
      shaderMode: config.shaderMode,
      visualPreset: config.visualPreset,
      engineOptions: config.engineOptions,
    });

    if (stopped) {
      await adapter.dispose();
      return {
        stop,
        resetCamera: () => {},
        isRunning: () => false,
      };
    }

    hooks?.onStatus?.('Loading scene');

    const layout = generateWarehouseLayout({
      rackCount: config.rackCount,
      seed: config.seed,
    });

    const activeForklifts =
      config.sceneMode === 'baseline' ? 0 : Math.max(0, config.forkliftCount);
    const sim = createWarehouseSimulation(layout, activeForklifts, config.seed);
    const simState = createSimulationState(activeForklifts, layout.camera);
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

    await adapter.loadScene(sceneDesc);
    adapter.setMode(config.sceneMode);

    const orbit = new OrbitCameraController(layout.camera);
    orbitController = orbit;
    detachControls = attachCanvasOrbitControls(canvas, orbit);

    orbit.applyToSimulationState(simState, true);
    adapter.sync(simState);
    adapter.render();

    running = true;
    hooks?.onStatus?.(`Exploring (${config.sceneMode})`);

    let lastTimestamp = performance.now();
    const tick = (now: number): void => {
      if (stopped || !running) return;
      const intervalMs = now - lastTimestamp;
      lastTimestamp = now;

      const cpuStart = performance.now();
      if (config.sceneMode !== 'baseline') {
        stepWarehouseSimulation(sim, simState, FIXED_SIM_DT, config.sceneMode);
      }
      // Keep interactive camera in sync regardless of baseline or moving simulation.
      orbit.applyToSimulationState(simState, config.sceneMode !== 'baseline');
      adapter.sync(simState);
      adapter.render();
      const cpuMs = performance.now() - cpuStart;

      if (config.liveUi) {
        hooks?.onFrame?.(intervalMs, cpuMs);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return {
      stop,
      resetCamera: () => {
        orbitController?.reset();
      },
      isRunning: () => running && !stopped,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}
