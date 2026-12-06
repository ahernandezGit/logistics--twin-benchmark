import type {
  Backend,
  BenchmarkConfig,
  Compression,
  GeometryStrategy,
  SceneMode,
  ShaderMode,
  VisualPreset,
} from '@ltb/core';

export interface ControlPanelHandle {
  setRunning(running: boolean, statusText?: string): void;
  setStatus(text: string, variant?: 'idle' | 'running' | 'done' | 'error'): void;
}

export function createControlPanel(
  root: HTMLElement,
  initialConfig: BenchmarkConfig,
  onRun: (config: BenchmarkConfig) => void,
  onRunLeak?: (config: BenchmarkConfig, cycles: number) => void,
  onExplore?: (config: BenchmarkConfig) => void,
): ControlPanelHandle {
  root.innerHTML = '';

  const form = document.createElement('form');
  form.className = 'ltb-panel';

  const header = document.createElement('div');
  header.className = 'ltb-panel-header';
  const title = document.createElement('h1');
  title.textContent = 'Logistics Twin Benchmark';
  const badge = document.createElement('span');
  badge.className = 'ltb-status ltb-status--idle';
  badge.textContent = 'Idle';
  header.append(title, badge);
  form.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'ltb-form-grid';

  function makeField(labelText: string, control: HTMLElement): HTMLLabelElement {
    const label = document.createElement('label');
    label.className = 'ltb-field';
    const span = document.createElement('span');
    span.textContent = labelText;
    label.append(span, control);
    return label;
  }

  // Engine select
  const engineSelect = document.createElement('select');
  engineSelect.name = 'engine';
  engineSelect.innerHTML = `
    <option value="three">Three.js (WebGPURenderer)</option>
    <option value="babylon">Babylon.js (WebGPUEngine / Engine)</option>
  `;
  engineSelect.value = initialConfig.engine;

  // Backend select
  const backendSelect = document.createElement('select');
  backendSelect.name = 'backend';
  backendSelect.innerHTML = `
    <option value="webgpu">WebGPU</option>
    <option value="webgl2">WebGL2</option>
  `;
  backendSelect.value = initialConfig.backend;

  // Scene mode select
  const modeSelect = document.createElement('select');
  modeSelect.name = 'mode';
  modeSelect.innerHTML = `
    <option value="baseline">Baseline (Static Twin)</option>
    <option value="operation">Operation (Orbital + Forklifts)</option>
    <option value="flood-stress">Flood Stress (WebGPU Compute)</option>
  `;
  modeSelect.value = initialConfig.sceneMode;

  // Shader mode select
  const shaderSelect = document.createElement('select');
  shaderSelect.name = 'shader';
  shaderSelect.innerHTML = `
    <option value="idiomatic">Idiomatic (TSL / WGSL)</option>
    <option value="shared-wgsl">Shared WGSL Kernel (wgslFn)</option>
  `;
  shaderSelect.value = initialConfig.shaderMode;

  // Visual preset select
  const visualSelect = document.createElement('select');
  visualSelect.name = 'visual';
  visualSelect.innerHTML = `
    <option value="baseline">Baseline (Pure Benchmark)</option>
    <option value="showcase">Showcase (IBL + Shadows + Fluid)</option>
  `;
  visualSelect.value = initialConfig.visualPreset;

  // Strategy select
  const strategySelect = document.createElement('select');
  strategySelect.name = 'strategy';
  strategySelect.innerHTML = `
    <option value="parametric">Parametric (Procedural)</option>
    <option value="static-mesh">Static Mesh (GLB)</option>
    <option value="hybrid-splat" disabled>Hybrid 3DGS (v0.3)</option>
  `;
  strategySelect.value = initialConfig.geometryStrategy;

  // Compression select
  const compressionSelect = document.createElement('select');
  compressionSelect.name = 'compression';
  compressionSelect.innerHTML = `
    <option value="raw">Raw GLB</option>
    <option value="compressed">Compressed (Meshopt + Quantize)</option>
  `;
  compressionSelect.value = initialConfig.compression;

  // Rack count
  const rackInput = document.createElement('input');
  rackInput.type = 'number';
  rackInput.name = 'racks';
  rackInput.min = '1';
  rackInput.max = '5000';
  rackInput.step = '1';
  rackInput.value = String(initialConfig.rackCount);

  // Forklift count
  const forkliftInput = document.createElement('input');
  forkliftInput.type = 'number';
  forkliftInput.name = 'forklifts';
  forkliftInput.min = '0';
  forkliftInput.max = '64';
  forkliftInput.step = '1';
  forkliftInput.value = String(initialConfig.forkliftCount);

  // Particle count
  const particleSelect = document.createElement('select');
  particleSelect.name = 'particles';
  particleSelect.innerHTML = `
    <option value="16384">16,384 particles</option>
    <option value="50000">50,000 particles</option>
    <option value="100000">100,000 particles</option>
    <option value="250000">250,000 particles</option>
  `;
  const initParticles = String(
    initialConfig.particleCount > 0 ? initialConfig.particleCount : 50000,
  );
  if (![...particleSelect.options].some((o) => o.value === initParticles)) {
    const customOpt = document.createElement('option');
    customOpt.value = initParticles;
    customOpt.textContent = `${Number(initParticles).toLocaleString('en-US')} particles`;
    particleSelect.appendChild(customOpt);
  }
  particleSelect.value = initParticles;

  // Seed
  const seedInput = document.createElement('input');
  seedInput.type = 'number';
  seedInput.name = 'seed';
  seedInput.step = '1';
  seedInput.value = String(initialConfig.seed);

  // Warmup
  const warmupInput = document.createElement('input');
  warmupInput.type = 'number';
  warmupInput.name = 'warmup';
  warmupInput.min = '0';
  warmupInput.max = '60';
  warmupInput.step = '0.5';
  warmupInput.value = String(initialConfig.warmupSeconds);

  // Measure
  const measureInput = document.createElement('input');
  measureInput.type = 'number';
  measureInput.name = 'measure';
  measureInput.min = '1';
  measureInput.max = '120';
  measureInput.step = '1';
  measureInput.value = String(initialConfig.measureSeconds);

  grid.append(
    makeField('Engine', engineSelect),
    makeField('Backend', backendSelect),
    makeField('Scene Mode', modeSelect),
    makeField('Visual Preset', visualSelect),
    makeField('Geometry Strategy', strategySelect),
    makeField('Compression (GLB)', compressionSelect),
    makeField('Rack Count (1-5000)', rackInput),
    makeField('Forklifts (0-64)', forkliftInput),
    makeField('Flood Particles', particleSelect),
    makeField('Compute Shader Mode', shaderSelect),
    makeField('PRNG Seed', seedInput),
    makeField('Warmup (s)', warmupInput),
    makeField('Measure (s)', measureInput),
  );
  form.appendChild(grid);

  const checksRow = document.createElement('div');
  checksRow.className = 'ltb-checks-row';

  const liveUiLabel = document.createElement('label');
  liveUiLabel.className = 'ltb-checkbox';
  const liveUiCheck = document.createElement('input');
  liveUiCheck.type = 'checkbox';
  liveUiCheck.checked = initialConfig.liveUi;
  liveUiLabel.append(liveUiCheck, document.createTextNode('Live Telemetry Chart'));

  const snapshotLabel = document.createElement('label');
  snapshotLabel.className = 'ltb-checkbox';
  const snapshotCheck = document.createElement('input');
  snapshotCheck.type = 'checkbox';
  snapshotCheck.checked = Boolean(initialConfig.engineOptions.snapshotRendering);
  snapshotLabel.append(
    snapshotCheck,
    document.createTextNode('Babylon Snapshot Rendering (WebGPU)'),
  );

  const updateDependentFields = (): void => {
    const mode = modeSelect.value as SceneMode;
    const isFlood = mode === 'flood-stress';
    const isBaseline = mode === 'baseline';

    const webgl2Opt = backendSelect.querySelector('option[value="webgl2"]') as HTMLOptionElement | null;
    if (webgl2Opt) {
      webgl2Opt.disabled = isFlood;
    }
    if (isFlood && backendSelect.value === 'webgl2') {
      backendSelect.value = 'webgpu';
    }

    const snapshotEnabled =
      engineSelect.value === 'babylon' && backendSelect.value === 'webgpu';
    snapshotCheck.disabled = !snapshotEnabled;
    snapshotLabel.classList.toggle('ltb-checkbox--disabled', !snapshotEnabled);

    const isStaticMesh = strategySelect.value === 'static-mesh';
    compressionSelect.disabled = !isStaticMesh;

    forkliftInput.disabled = isBaseline;
    if (!isBaseline && Number(forkliftInput.value) === 0) {
      forkliftInput.value = '16';
    }

    particleSelect.disabled = !isFlood;
    shaderSelect.disabled = !isFlood || engineSelect.value !== 'three';
  };
  updateDependentFields();
  engineSelect.addEventListener('change', updateDependentFields);
  backendSelect.addEventListener('change', updateDependentFields);
  modeSelect.addEventListener('change', updateDependentFields);
  strategySelect.addEventListener('change', updateDependentFields);

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'ltb-actions-wrap';

  const leakBtn = document.createElement('button');
  leakBtn.type = 'button';
  leakBtn.className = 'ltb-leak-btn';
  leakBtn.setAttribute('data-ltb-run-leak', '1');
  leakBtn.textContent = 'Run 10× Leak Test';

  const exploreBtn = document.createElement('button');
  exploreBtn.type = 'button';
  exploreBtn.className = 'ltb-explore-btn';
  exploreBtn.setAttribute('data-ltb-explore', '1');
  exploreBtn.textContent = 'Explore Scene';

  const runBtn = document.createElement('button');
  runBtn.type = 'submit';
  runBtn.className = 'ltb-run-btn';
  runBtn.textContent = 'Run Benchmark';

  actionsWrap.append(leakBtn, exploreBtn, runBtn);
  checksRow.append(liveUiLabel, snapshotLabel, actionsWrap);
  form.appendChild(checksRow);

  const readConfig = (): BenchmarkConfig => {
    const sceneMode = modeSelect.value as SceneMode;
    const rackCount = Math.min(
      5000,
      Math.max(1, Math.floor(Number(rackInput.value) || 400)),
    );
    const forkliftCount =
      sceneMode === 'baseline'
        ? 0
        : Math.min(64, Math.max(0, Math.floor(Number(forkliftInput.value) || 0)));
    const particleCount =
      sceneMode === 'flood-stress'
        ? Math.max(1024, Math.floor(Number(particleSelect.value) || 50000))
        : 0;
    const shaderMode = shaderSelect.value as ShaderMode;
    const visualPreset = visualSelect.value as VisualPreset;
    const seed = Math.floor(Number(seedInput.value) || 42);
    const warmupSeconds = Math.max(0, Number(warmupInput.value) || 0);
    const measureSeconds = Math.max(1, Number(measureInput.value) || 10);

    return {
      ...initialConfig,
      engine: engineSelect.value,
      backend: (sceneMode === 'flood-stress' ? 'webgpu' : backendSelect.value) as Backend,
      sceneMode,
      shaderMode,
      visualPreset,
      geometryStrategy: strategySelect.value as GeometryStrategy,
      compression: compressionSelect.value as Compression,
      rackCount,
      forkliftCount,
      particleCount,
      seed,
      warmupSeconds,
      measureSeconds,
      liveUi: liveUiCheck.checked,
      engineOptions: {
        snapshotRendering:
          engineSelect.value === 'babylon' &&
          backendSelect.value === 'webgpu' &&
          snapshotCheck.checked,
      },
    };
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onRun(readConfig());
  });

  leakBtn.addEventListener('click', () => {
    if (onRunLeak) {
      onRunLeak(readConfig(), 10);
    }
  });

  exploreBtn.addEventListener('click', () => {
    if (onExplore) {
      onExplore(readConfig());
    }
  });

  root.appendChild(form);

  return {
    setRunning(running, statusText) {
      runBtn.disabled = running;
      leakBtn.disabled = running;
      exploreBtn.disabled = running;
      if (statusText !== undefined) {
        badge.textContent = statusText;
      }
    },
    setStatus(text, variant = 'idle') {
      badge.textContent = text;
      badge.className = `ltb-status ltb-status--${variant}`;
    },
  };
}
