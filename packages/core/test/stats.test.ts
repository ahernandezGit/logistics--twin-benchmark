import { describe, expect, it } from 'vitest';
import { RingBuffer, summarize } from '../src/stats';

describe('stats', () => {
  it('RingBuffer stores latest N items in chronological order without overflow bugs', () => {
    const ring = new RingBuffer(4);
    ring.push(10);
    ring.push(20);
    ring.push(30);
    expect(ring.length).toBe(3);
    expect(ring.toArray()).toEqual([10, 20, 30]);

    ring.push(40);
    ring.push(50);
    ring.push(60);
    expect(ring.length).toBe(4);
    expect(ring.toArray()).toEqual([30, 40, 50, 60]);

    const dst = new Float64Array(4);
    const copied = ring.copyTo(dst);
    expect(copied).toBe(4);
    expect(Array.from(dst)).toEqual([30, 40, 50, 60]);
  });

  it('summarize computes exact percentiles and 1% low on known arrays', () => {
    const n = 100;
    const values = new Float64Array(n);
    const scratch = new Float64Array(n);
    // Reverse order 100..1 to ensure sorting does not mutate input
    for (let i = 0; i < n; i++) {
      values[i] = n - i;
    }

    const stats = summarize(values, n, scratch);
    expect(stats.count).toBe(100);
    expect(stats.min).toBe(1);
    expect(stats.max).toBe(100);
    expect(stats.mean).toBeCloseTo(50.5, 6);
    expect(stats.p50).toBe(50);
    expect(stats.p95).toBe(95);
    expect(stats.p99).toBe(99);
    // Worst 1% of 100 frames = 1 frame (100 ms) => 10 FPS
    expect(stats.onePercentLowMs).toBe(100);
    expect(stats.onePercentLowFps).toBe(10);
    // Input preserved
    expect(values[0]).toBe(100);
    expect(values[99]).toBe(1);
  });

  it('computes 1% low across multiple worst frames when count > 100', () => {
    const n = 200;
    const values = new Float64Array(n);
    const scratch = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      values[i] = 10;
    }
    // Worst 1% of 200 = 2 frames: 50 ms and 30 ms => mean 40 ms => 25 FPS
    values[10] = 50;
    values[150] = 30;

    const stats = summarize(values, n, scratch);
    expect(stats.onePercentLowMs).toBe(40);
    expect(stats.onePercentLowFps).toBe(25);
  });
});
