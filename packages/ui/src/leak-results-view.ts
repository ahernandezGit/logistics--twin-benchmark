import {
  leakReportFilename,
  leakReportToJson,
  type LeakTestReport,
} from '@ltb/core';

function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return 'N/A';
  }
  const abs = Math.abs(bytes);
  const sign = bytes < 0 ? '-' : '';
  if (abs >= 1024 * 1024) {
    return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (abs >= 1024) {
    return `${sign}${(abs / 1024).toFixed(1)} KiB`;
  }
  return `${bytes} B`;
}

function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${value.toFixed(1)} ms`;
}

export function createLeakResultsView(
  root: HTMLElement,
  report: LeakTestReport,
): void {
  root.innerHTML = '';

  const container = document.createElement('section');
  container.className = 'ltb-results';

  const topBar = document.createElement('div');
  topBar.className = 'ltb-results-header';

  const heading = document.createElement('h2');
  heading.textContent = `Memory Leak Test (${report.cycles}×): ${report.adapter.name} (${report.adapter.version}) · ${report.config.backend.toUpperCase()} · ${report.config.geometryStrategy} · Status: ${report.analysis.status.toUpperCase()}`;

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'ltb-export-btn';
  exportBtn.setAttribute('data-ltb-export', 'json');
  exportBtn.textContent = 'Export JSON';
  exportBtn.addEventListener('click', () => {
    const blob = new Blob([leakReportToJson(report)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = leakReportFilename(report);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  topBar.append(heading, exportBtn);
  container.appendChild(topBar);

  const cards = document.createElement('div');
  cards.className = 'ltb-results-grid';

  const summaryCard = document.createElement('div');
  summaryCard.className = 'ltb-result-card';
  const summaryTitle = document.createElement('h3');
  summaryTitle.textContent = 'Leak Analysis';
  summaryCard.appendChild(summaryTitle);

  const summaryRows: [string, string][] = [
    ['Status', report.analysis.status.toUpperCase()],
    ['Baseline Cycle', report.analysis.baselineCycle !== null ? `Cycle ${report.analysis.baselineCycle}` : 'N/A'],
    ['Post-Dispose Heap Delta', fmtBytes(report.analysis.heapDeltaAfterDisposeBytes)],
    [
      'Heap Slope / Cycle',
      report.analysis.heapSlopeBytesPerCycle !== null
        ? `${fmtBytes(report.analysis.heapSlopeBytesPerCycle)} / cycle`
        : 'N/A',
    ],
    [
      'Heap Growth Ratio',
      report.analysis.heapGrowthRatio !== null
        ? `${report.analysis.heapGrowthRatio.toFixed(3)}×`
        : 'N/A',
    ],
    ['Explicit gc() Available', String(report.analysis.gcAvailable)],
    ['UA Specific Memory (Before)', fmtBytes(report.uaSpecificMemoryBeforeBytes)],
    ['UA Specific Memory (After)', fmtBytes(report.uaSpecificMemoryAfterBytes)],
    ['crossOriginIsolated', String(report.environment.crossOriginIsolated)],
    ['External Requests', String(report.analysis.externalRequests.length)],
  ];

  const summaryTable = document.createElement('table');
  summaryTable.className = 'ltb-kv-table';
  for (const [k, v] of summaryRows) {
    const tr = document.createElement('tr');
    const tdK = document.createElement('td');
    tdK.textContent = k;
    const tdV = document.createElement('td');
    tdV.textContent = v;
    tr.append(tdK, tdV);
    summaryTable.appendChild(tr);
  }
  summaryCard.appendChild(summaryTable);
  cards.appendChild(summaryCard);

  const cyclesCard = document.createElement('div');
  cyclesCard.className = 'ltb-result-card ltb-result-card--wide';
  const cyclesTitle = document.createElement('h3');
  cyclesTitle.textContent = 'Per-Cycle Mount / Dispose Telemetry';
  cyclesCard.appendChild(cyclesTitle);

  const table = document.createElement('table');
  table.className = 'ltb-kv-table';
  const thead = document.createElement('thead');
  thead.innerHTML =
    '<tr><th>Cycle</th><th>Init</th><th>Load</th><th>Dispose</th><th>Heap Before</th><th>Heap After</th><th>Geoms</th><th>Textures</th><th>GC</th></tr>';
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const s of report.samples) {
    const tr = document.createElement('tr');
    const cells = [
      String(s.cycle),
      fmtMs(s.initMs),
      fmtMs(s.loadMs),
      fmtMs(s.disposeMs),
      fmtBytes(s.jsHeapBeforeDisposeBytes),
      fmtBytes(s.jsHeapAfterDisposeBytes),
      Number.isFinite(s.activeGeometriesBeforeDispose)
        ? String(s.activeGeometriesBeforeDispose)
        : 'N/A',
      Number.isFinite(s.activeTexturesBeforeDispose)
        ? String(s.activeTexturesBeforeDispose)
        : 'N/A',
      s.gcInvoked ? 'yes' : 'no',
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  cyclesCard.appendChild(table);
  cards.appendChild(cyclesCard);

  container.appendChild(cards);
  root.appendChild(container);
}
