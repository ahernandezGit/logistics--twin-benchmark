import { RingBuffer } from '@ltb/core';

export interface FrameChartHandle {
  pushSample(intervalMs: number, cpuMs: number): void;
  draw(): void;
  clear(): void;
}

const CHART_CAPACITY = 300;

export function createFrameChart(canvas: HTMLCanvasElement): FrameChartHandle {
  const ctx = canvas.getContext('2d');
  const intervalRing = new RingBuffer(CHART_CAPACITY);
  const cpuRing = new RingBuffer(CHART_CAPACITY);
  const intervalScratch = new Float64Array(CHART_CAPACITY);
  const cpuScratch = new Float64Array(CHART_CAPACITY);

  const draw = (): void => {
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, w, h);

    const count = intervalRing.copyTo(intervalScratch);
    cpuRing.copyTo(cpuScratch);

    let maxVal = 33.33;
    for (let i = 0; i < count; i++) {
      const iv = intervalScratch[i]!;
      const cv = cpuScratch[i]!;
      if (iv > maxVal) maxVal = iv;
      if (cv > maxVal) maxVal = cv;
    }
    const ceilMs = Math.ceil(maxVal / 5) * 5;

    // Reference lines: 8.33ms (120Hz) & 16.67ms (60Hz)
    const drawRefLine = (ms: number, label: string, color: string): void => {
      if (ms > ceilMs) return;
      const y = h - (ms / ceilMs) * (h - 20) - 10;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = '11px monospace';
      ctx.fillText(label, 6, y - 3);
    };

    drawRefLine(16.67, '16.7ms (60Hz)', 'rgba(148, 163, 184, 0.35)');
    drawRefLine(8.33, '8.3ms (120Hz)', 'rgba(148, 163, 184, 0.25)');

    if (count < 2) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px sans-serif';
      ctx.fillText('Waiting for frame samples...', 12, h / 2);
      return;
    }

    const plotSeries = (buf: Float64Array, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const x = (i / (CHART_CAPACITY - 1)) * w;
        const y = h - (buf[i]! / ceilMs) * (h - 20) - 10;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    plotSeries(intervalScratch, '#38bdf8');
    plotSeries(cpuScratch, '#fbbf24');

    // Legend
    ctx.font = '11px monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('rAF interval (ms)', w - 250, 14);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText('CPU sync+render (ms)', w - 135, 14);
  };

  return {
    pushSample(intervalMs, cpuMs) {
      intervalRing.push(intervalMs);
      cpuRing.push(cpuMs);
    },
    draw,
    clear() {
      intervalRing.clear();
      cpuRing.clear();
      draw();
    },
  };
}
