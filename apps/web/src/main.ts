import './style.css';
import {
  runBenchmark,
  runLeakTest,
  startExploreSession,
  type AdapterFactory,
  type Backend,
  type BenchmarkConfig,
  type Compression,
  type GeometryStrategy,
  type SceneMode,
  type ShaderMode,
  type VisualPreset,
} from '@ltb/core';
import {
  createControlPanel,
  createFrameChart,
  createLeakResultsView,
  createResultsView,
  createStatsView,
} from '@ltb/ui';

type RunTask = 'benchmark' | 'leak' | 'explore';

function parseUrlConfig(): {
  config: BenchmarkConfig;
  autorun: boolean;
  task: RunTask;
  cycles: number;
} {
  const params = new URLSearchParams(location.search);

  const engine = params.get('engine') === 'babylon' ? 'babylon' : 'three';
  const rawMode = params.get('mode');
  const sceneMode: SceneMode =
    rawMode === 'operation' || rawMode === 'flood-stress' ? rawMode : 'baseline';
  const backend: Backend =
    sceneMode === 'flood-stress'
      ? 'webgpu'
      : params.get('backend') === 'webgl2'
        ? 'webgl2'
        : 'webgpu';
  const shaderMode: ShaderMode =
    params.get('shader') === 'shared-wgsl' ? 'shared-wgsl' : 'idiomatic';
  const visualPreset: VisualPreset =
    params.get('visual') === 'showcase' ? 'showcase' : 'baseline';
  const rawStrategy = params.get('strategy');
  const geometryStrategy: GeometryStrategy =
    rawStrategy === 'static-mesh' ? 'static-mesh' : 'parametric';
  const compression: Compression =
    params.get('compression') === 'compressed' ? 'compressed' : 'raw';

  const rackCount = Math.min(
    5000,
    Math.max(1, Math.floor(Number(params.get('racks')) || 400)),
  );
  const forkliftCount =
    sceneMode === 'baseline'
      ? 0
      : Math.min(
          64,
          Math.max(
            0,
            Math.floor(
              params.has('forklifts') ? Number(params.get('forklifts')) || 0 : 16,
            ),
          ),
        );
  const particleCount =
    sceneMode === 'flood-stress'
      ? Math.min(
          500000,
          Math.max(
            1024,
            Math.floor(
              params.has('particles')
                ? Number(params.get('particles')) || 50000
                : 50000,
            ),
          ),
        )
      : 0;
  const seed = Math.floor(Number(params.get('seed')) || 42);
  const warmupSeconds = Math.max(
    0,
    params.has('warmup') ? Number(params.get('warmup')) || 0 : 2,
  );
  const measureSeconds = Math.max(
    1,
    params.has('measure') ? Number(params.get('measure')) || 10 : 10,
  );
  const liveUi = params.get('liveUi') !== '0';
  const snapshotRendering = params.get('snapshot') === '1';
  const autorun = params.get('autorun') === '1';
  const rawTask = params.get('task');
  const task: RunTask =
    rawTask === 'leak' ? 'leak' : rawTask === 'explore' ? 'explore' : 'benchmark';
  const cycles = Math.min(
    50,
    Math.max(2, Math.floor(Number(params.get('cycles')) || 10)),
  );

  return {
    config: {
      engine,
      backend,
      sceneMode,
      shaderMode,
      visualPreset,
      geometryStrategy,
      compression,
      rackCount,
      forkliftCount,
      particleCount,
      seed,
      width: 1600,
      height: 900,
      warmupSeconds,
      measureSeconds,
      liveUi,
      engineOptions: {
        snapshotRendering,
      },
    },
    autorun,
    task,
    cycles,
  };
}

function buildRunUrl(
  config: BenchmarkConfig,
  task: RunTask,
  cycles = 10,
): string {
  const params = new URLSearchParams();
  params.set('engine', config.engine);
  params.set('backend', config.backend);
  params.set('mode', config.sceneMode);
  if (config.visualPreset === 'showcase') {
    params.set('visual', 'showcase');
  }
  if (config.sceneMode === 'flood-stress') {
    params.set('shader', config.shaderMode);
    params.set('particles', String(config.particleCount));
  }
  if (config.sceneMode !== 'baseline') {
    params.set('forklifts', String(config.forkliftCount));
  }
  params.set('strategy', config.geometryStrategy);
  if (config.geometryStrategy === 'static-mesh') {
    params.set('compression', config.compression);
  }
  params.set('racks', String(config.rackCount));
  params.set('seed', String(config.seed));
  params.set('warmup', String(config.warmupSeconds));
  params.set('measure', String(config.measureSeconds));
  params.set('liveUi', config.liveUi ? '1' : '0');
  if (config.engineOptions.snapshotRendering) {
    params.set('snapshot', '1');
  }
  if (task === 'leak') {
    params.set('task', 'leak');
    params.set('cycles', String(cycles));
  } else if (task === 'explore') {
    params.set('task', 'explore');
  }
  params.set('autorun', '1');
  return `${location.pathname}?${params.toString()}`;
}

async function loadAdapterFactory(engineId: string): Promise<AdapterFactory> {
  if (engineId === 'three') {
    const mod = await import('@ltb/adapter-three');
    return mod.createThreeAdapter;
  }
  if (engineId === 'babylon') {
    const mod = await import('@ltb/adapter-babylon');
    return mod.createBabylonAdapter;
  }
  throw new Error(`Unknown engine "${engineId}"`);
}

function addBanner(root: HTMLElement, message: string, isError = false): void {
  const div = document.createElement('div');
  div.className = isError ? 'ltb-banner ltb-banner--error' : 'ltb-banner';
  div.textContent = message;
  root.appendChild(div);
}

async function main(): Promise<void> {
  const bannerRoot = document.getElementById('banner-root')!;
  const controlRoot = document.getElementById('control-root')!;
  const exploreRoot = document.getElementById('explore-root')!;
  const liveStatsRoot = document.getElementById('live-stats-root')!;
  const resultsRoot = document.getElementById('results-root')!;
  const renderCanvas = document.getElementById('render-canvas') as HTMLCanvasElement;
  const chartCanvas = document.getElementById('frame-chart-canvas') as HTMLCanvasElement;

  const { config, autorun, task, cycles } = parseUrlConfig();

  window.__LTB__ = {
    status: 'idle',
    task,
    report: null,
    leakReport: null,
    error: null,
  };

  if (!globalThis.crossOriginIsolated) {
    addBanner(
      bannerRoot,
      'Warning: crossOriginIsolated is false. Ensure COOP/COEP headers are enabled for precise memory telemetry.',
    );
  }

  const panel = createControlPanel(
    controlRoot,
    config,
    (nextConfig) => {
      location.assign(buildRunUrl(nextConfig, 'benchmark'));
    },
    (nextConfig, requestedCycles) => {
      location.assign(buildRunUrl(nextConfig, 'leak', requestedCycles));
    },
    (nextConfig) => {
      location.assign(buildRunUrl(nextConfig, 'explore'));
    },
  );

  const liveStats = createStatsView(liveStatsRoot);
  const frameChart = createFrameChart(chartCanvas);
  frameChart.draw();

  if (!autorun) {
    return;
  }

  window.__LTB__ = {
    status: 'running',
    task,
    report: null,
    leakReport: null,
    error: null,
  };
  panel.setRunning(true);
  panel.setStatus(
    task === 'leak'
      ? `Leak Test: 0/${cycles}`
      : task === 'explore'
        ? 'Explore: init'
        : 'Running: init',
    'running',
  );

  try {
    const factory = await loadAdapterFactory(config.engine);

    if (task === 'explore') {
      let drawStride = 0;
      const session = await startExploreSession(config, factory, renderCanvas, {
        onStatus(detail) {
          panel.setStatus(detail, 'running');
        },
        onFrame(intervalMs, cpuMs) {
          liveStats.pushSample(intervalMs, cpuMs);
          frameChart.pushSample(intervalMs, cpuMs);
          drawStride++;
          if (drawStride % 4 === 0) {
            frameChart.draw();
          }
        },
      });

      const bar = document.createElement('section');
      bar.className = 'ltb-explore-bar';
      const legend = document.createElement('span');
      legend.className = 'ltb-explore-legend';
      legend.textContent =
        'Left-drag: Orbit · Right/Shift-drag: Pan · Scroll: Zoom · Double-click: Reset';

      const controls = document.createElement('div');
      controls.className = 'ltb-explore-actions';

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ltb-leak-btn';
      resetBtn.setAttribute('data-ltb-explore-reset', '1');
      resetBtn.textContent = 'Reset Camera';
      resetBtn.addEventListener('click', () => {
        session.resetCamera();
      });

      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'ltb-explore-btn';
      stopBtn.setAttribute('data-ltb-explore-stop', '1');
      stopBtn.textContent = 'Stop Explore';
      stopBtn.addEventListener('click', async () => {
        stopBtn.disabled = true;
        resetBtn.disabled = true;
        await session.stop();
        window.__LTB__ = {
          status: 'done',
          task,
          report: null,
          leakReport: null,
          error: null,
        };
        panel.setRunning(false);
        panel.setStatus('Stopped', 'done');
        bar.remove();
      });

      controls.append(resetBtn, stopBtn);
      bar.append(legend, controls);
      exploreRoot.replaceChildren(bar);

      window.addEventListener(
        'beforeunload',
        () => {
          void session.stop();
        },
        { once: true },
      );
      return;
    }

    if (task === 'leak') {
      const leakReport = await runLeakTest(config, factory, renderCanvas, cycles, {
        onCycle(sample, total) {
          panel.setStatus(`Leak Test: ${sample.cycle}/${total}`, 'running');
        },
      });

      window.__LTB__ = {
        status: 'done',
        task,
        report: null,
        leakReport,
        error: null,
      };
      panel.setRunning(false);
      panel.setStatus(`Done (${leakReport.analysis.status.toUpperCase()})`, 'done');
      createLeakResultsView(resultsRoot, leakReport);

      if (leakReport.analysis.externalRequests.length > 0) {
        addBanner(
          bannerRoot,
          `Warning: ${leakReport.analysis.externalRequests.length} external network request(s) detected: ${leakReport.analysis.externalRequests.join(', ')}`,
        );
      }
      return;
    }

    let drawStride = 0;

    const report = await runBenchmark(config, factory, renderCanvas, {
      onStatus(phase, detail) {
        panel.setStatus(
          detail ? `${phase}: ${detail}` : phase,
          phase === 'done' ? 'done' : phase === 'error' ? 'error' : 'running',
        );
      },
      onFrame(intervalMs, cpuMs) {
        liveStats.pushSample(intervalMs, cpuMs);
        frameChart.pushSample(intervalMs, cpuMs);
        drawStride++;
        if (drawStride % 4 === 0) {
          frameChart.draw();
        }
      },
    });

    frameChart.draw();
    window.__LTB__ = {
      status: 'done',
      task,
      report,
      leakReport: null,
      error: null,
    };
    panel.setRunning(false);
    panel.setStatus('Done', 'done');
    createResultsView(resultsRoot, report);

    if (report.externalRequests.length > 0) {
      addBanner(
        bannerRoot,
        `Warning: ${report.externalRequests.length} external network request(s) detected: ${report.externalRequests.join(', ')}`,
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    window.__LTB__ = {
      status: 'error',
      task,
      report: null,
      leakReport: null,
      error: message,
    };
    panel.setRunning(false);
    panel.setStatus('Error', 'error');
    addBanner(bannerRoot, `Run failed: ${message}`, true);
  }
}

void main();
