import { describe, expect, it } from 'vitest';
import { analyzeLeakSamples, type LeakCycleSample } from '../src/leak-test';

function makeSample(
  cycle: number,
  heapAfterDispose: number | null,
): LeakCycleSample {
  return {
    cycle,
    initMs: 10,
    loadMs: 20,
    disposeMs: 5,
    jsHeapBeforeDisposeBytes: heapAfterDispose !== null ? heapAfterDispose + 1_000_000 : null,
    jsHeapAfterDisposeBytes: heapAfterDispose,
    activeGeometriesBeforeDispose: 7,
    activeTexturesBeforeDispose: 0,
    gcInvoked: heapAfterDispose !== null,
  };
}

describe('analyzeLeakSamples', () => {
  it('returns pass for stable heap across 10 cycles even with cycle-1 warmup jump', () => {
    const samples: LeakCycleSample[] = [
      makeSample(1, 20 * 1024 * 1024),
      makeSample(2, 24 * 1024 * 1024),
      makeSample(3, 24.1 * 1024 * 1024),
      makeSample(4, 23.9 * 1024 * 1024),
      makeSample(5, 24.0 * 1024 * 1024),
      makeSample(6, 24.2 * 1024 * 1024),
      makeSample(7, 24.0 * 1024 * 1024),
      makeSample(8, 24.1 * 1024 * 1024),
      makeSample(9, 24.0 * 1024 * 1024),
      makeSample(10, 24.1 * 1024 * 1024),
    ];

    const result = analyzeLeakSamples(samples, []);
    expect(result.status).toBe('pass');
    expect(result.baselineCycle).toBe(2);
    expect(result.heapSlopeBytesPerCycle!).toBeLessThan(64 * 1024);
    expect(result.gcAvailable).toBe(true);
  });

  it('returns warn and accurate slope when heap grows linearly (+2 MiB/cycle)', () => {
    const mib = 1024 * 1024;
    const samples: LeakCycleSample[] = Array.from({ length: 10 }, (_, idx) =>
      makeSample(idx + 1, (20 + idx * 2) * mib),
    );

    const result = analyzeLeakSamples(samples, []);
    expect(result.status).toBe('warn');
    expect(result.baselineCycle).toBe(2);
    expect(result.heapSlopeBytesPerCycle).toBeCloseTo(2 * mib, 0);
    expect(result.heapDeltaAfterDisposeBytes).toBeCloseTo(16 * mib, 0);
  });

  it('returns inconclusive when performance.memory is unavailable', () => {
    const samples: LeakCycleSample[] = Array.from({ length: 10 }, (_, idx) =>
      makeSample(idx + 1, null),
    );

    const result = analyzeLeakSamples(samples, []);
    expect(result.status).toBe('inconclusive');
    expect(result.heapSlopeBytesPerCycle).toBeNull();
    expect(result.heapDeltaAfterDisposeBytes).toBeNull();
    expect(result.gcAvailable).toBe(false);
  });
});
