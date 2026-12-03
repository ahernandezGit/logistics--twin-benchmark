import {
  reportFilename,
  reportToJson,
  type BenchmarkReport,
} from '@ltb/core';

function fmtNum(value: number | null | undefined, digits = 2, suffix = ''): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${value.toFixed(digits)}${suffix}`;
}

function fmtInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return Math.round(value).toLocaleString('en-US');
}

function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return 'N/A';
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${bytes} B`;
}

export function createResultsView(root: HTMLElement, report: BenchmarkReport): void {
  root.innerHTML = '';

  const container = document.createElement('section');
  container.className = 'ltb-results';

  const topBar = document.createElement('div');
  topBar.className = 'ltb-results-header';

  const heading = document.createElement('h2');
  heading.textContent = `Results: ${report.adapter.name} (${report.adapter.version}) · ${report.adapter.capabilities.backend.toUpperCase()} · ${report.config.geometryStrategy}`;

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'ltb-export-btn';
  exportBtn.setAttribute('data-ltb-export', 'json');
  exportBtn.textContent = 'Export JSON';
  exportBtn.addEventListener('click', () => {
    const blob = new Blob([reportToJson(report)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = reportFilename(report);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  topBar.append(heading, exportBtn);
  container.appendChild(topBar);

  const cards = document.createElement('div');
  cards.className = 'ltb-results-grid';

  const addSection = (titleText: string, rows: [string, string][]): void => {
    const card = document.createElement('div');
    card.className = 'ltb-result-card';
    const h3 = document.createElement('h3');
    h3.textContent = titleText;
    card.appendChild(h3);

    const table = document.createElement('table');
    table.className = 'ltb-kv-table';
    for (const [k, v] of rows) {
      const tr = document.createElement('tr');
      const tdK = document.createElement('td');
      tdK.textContent = k;
      const tdV = document.createElement('td');
      tdV.textContent = v;
      tr.append(tdK, tdV);
      table.appendChild(tr);
    }
    card.appendChild(table);
    cards.appendChild(card);
  };

  const fi = report.summary.frameInterval;
  const cf = report.summary.cpuFrame;

  addSection('Frame Interval (rAF)', [
    ['Samples', fmtInt(fi.count)],
    ['Mean', fmtNum(fi.mean, 2, ' ms')],
    ['P50', fmtNum(fi.p50, 2, ' ms')],
    ['P95', fmtNum(fi.p95, 2, ' ms')],
    ['P99', fmtNum(fi.p99, 2, ' ms')],
    ['1% Low', `${fmtNum(fi.onePercentLowMs, 2, ' ms')} (${fmtNum(fi.onePercentLowFps, 1, ' FPS')})`],
    ['Min / Max', `${fmtNum(fi.min, 2)} / ${fmtNum(fi.max, 2, ' ms')}`],
  ]);

  addSection('CPU Frame (sync + render)', [
    ['Samples', fmtInt(cf.count)],
    ['Mean', fmtNum(cf.mean, 2, ' ms')],
    ['P50', fmtNum(cf.p50, 2, ' ms')],
    ['P95', fmtNum(cf.p95, 2, ' ms')],
    ['P99', fmtNum(cf.p99, 2, ' ms')],
    ['Min / Max', `${fmtNum(cf.min, 2)} / ${fmtNum(cf.max, 2, ' ms')}`],
  ]);

  addSection('Load & TTFF', [
    ['TTFF', fmtNum(report.load.ttffMs, 1, ' ms')],
    ['Adapter Init', fmtNum(report.load.adapterInitMs, 1, ' ms')],
    ['Asset Fetch', fmtNum(report.load.fetchMs, 1, ' ms')],
    ['Scene Build', fmtNum(report.load.sceneBuildMs, 1, ' ms')],
    ['GLB Parse', fmtNum(report.load.parseMs, 1, ' ms')],
    ['Buffer Upload', fmtNum(report.load.uploadMs, 1, ' ms')],
    ['Shader Compile', fmtNum(report.load.compileMs, 1, ' ms')],
  ]);

  addSection('Scene Ground Truth & Counters', [
    ['Instances (Ground Truth)', fmtInt(report.scene.instances)],
    ['Triangles (Ground Truth)', fmtInt(report.scene.triangles)],
    ['Estimated GPU Bytes', fmtBytes(report.scene.estimatedGpuBytes)],
    ['Draw Calls (Engine)', fmtInt(report.engineCounters.drawCalls)],
    ['Triangles (Engine Counter)', fmtInt(report.engineCounters.triangles)],
    ['Active Geometries / Textures', `${fmtInt(report.engineCounters.activeGeometries)} / ${fmtInt(report.engineCounters.activeTextures)}`],
    ['GPU Compute / Sort / Render', `${fmtNum(report.engineCounters.gpuComputeMs)} / ${fmtNum(report.engineCounters.gpuSortMs)} / ${fmtNum(report.engineCounters.gpuRenderMs)}`],
  ]);

  const gpuInfo = report.environment.gpuAdapterInfo;
  const gpuLabel = gpuInfo
    ? [gpuInfo.vendor, gpuInfo.architecture, gpuInfo.device, gpuInfo.description]
        .filter((s) => s.length > 0)
        .join(' · ') || 'Available (no metadata exposed)'
    : 'N/A';

  addSection('Memory & Environment', [
    ['JS Heap (After Load)', fmtBytes(report.memory.jsHeapAfterLoadBytes)],
    ['JS Heap (After Measure)', fmtBytes(report.memory.jsHeapAfterMeasureBytes)],
    ['UA Specific Memory', fmtBytes(report.memory.uaSpecificMemoryBytes)],
    ['crossOriginIsolated', String(report.environment.crossOriginIsolated)],
    ['Timestamp Query Support', String(report.adapter.capabilities.timestampQuery)],
    ['GPU Adapter', gpuLabel],
    ['External Requests', String(report.externalRequests.length)],
  ]);

  container.appendChild(cards);
  root.appendChild(container);
}
