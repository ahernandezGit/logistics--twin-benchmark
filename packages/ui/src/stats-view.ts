import { RingBuffer, summarize } from '@ltb/core';

export interface LiveStatsHandle {
  pushSample(intervalMs: number, cpuMs: number): void;
  reset(): void;
}

const LIVE_CAPACITY = 600;
const REFRESH_INTERVAL_MS = 500;

function fmt(val: number, digits = 2): string {
  return Number.isFinite(val) ? val.toFixed(digits) : 'N/A';
}

export function createStatsView(root: HTMLElement): LiveStatsHandle {
  root.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'ltb-live-stats';

  const makeCard = (label: string): HTMLElement => {
    const card = document.createElement('div');
    card.className = 'ltb-stat-card';
    const lbl = document.createElement('div');
    lbl.className = 'ltb-stat-label';
    lbl.textContent = label;
    const val = document.createElement('div');
    val.className = 'ltb-stat-value';
    val.textContent = '--';
    card.append(lbl, val);
    grid.appendChild(card);
    return val;
  };

  const p50El = makeCard('Interval P50');
  const p95El = makeCard('Interval P95');
  const p99El = makeCard('Interval P99');
  const lowEl = makeCard('1% Low');
  const cpuP95El = makeCard('CPU P95');

  root.appendChild(grid);

  const intervalRing = new RingBuffer(LIVE_CAPACITY);
  const cpuRing = new RingBuffer(LIVE_CAPACITY);
  const copyBuf = new Float64Array(LIVE_CAPACITY);
  const sortScratch = new Float64Array(LIVE_CAPACITY);
  let lastRefreshMs = 0;

  return {
    pushSample(intervalMs, cpuMs) {
      intervalRing.push(intervalMs);
      cpuRing.push(cpuMs);

      const now = performance.now();
      if (now - lastRefreshMs < REFRESH_INTERVAL_MS) return;
      lastRefreshMs = now;

      const ic = intervalRing.copyTo(copyBuf);
      const ivStats = summarize(copyBuf, ic, sortScratch);

      const cc = cpuRing.copyTo(copyBuf);
      const cpuStats = summarize(copyBuf, cc, sortScratch);

      p50El.textContent = `${fmt(ivStats.p50)} ms`;
      p95El.textContent = `${fmt(ivStats.p95)} ms`;
      p99El.textContent = `${fmt(ivStats.p99)} ms`;
      lowEl.textContent = `${fmt(ivStats.onePercentLowMs)} ms (${fmt(ivStats.onePercentLowFps, 1)} FPS)`;
      cpuP95El.textContent = `${fmt(cpuStats.p95)} ms`;
    },
    reset() {
      intervalRing.clear();
      cpuRing.clear();
      lastRefreshMs = 0;
      p50El.textContent = '--';
      p95El.textContent = '--';
      p99El.textContent = '--';
      lowEl.textContent = '--';
      cpuP95El.textContent = '--';
    },
  };
}
