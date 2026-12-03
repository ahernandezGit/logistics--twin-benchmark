export interface SummaryStats {
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  onePercentLowMs: number;
  onePercentLowFps: number;
  min: number;
  max: number;
  count: number;
}

/**
 * Fixed-capacity Float64 ring buffer that never allocates during push().
 */
export class RingBuffer {
  readonly capacity: number;
  readonly data: Float64Array;
  private writeIdx = 0;
  private filled = 0;

  constructor(capacity: number) {
    if (capacity <= 0) {
      throw new RangeError('RingBuffer capacity must be positive');
    }
    this.capacity = capacity;
    this.data = new Float64Array(capacity);
  }

  get length(): number {
    return this.filled;
  }

  push(value: number): void {
    this.data[this.writeIdx] = value;
    this.writeIdx = (this.writeIdx + 1) % this.capacity;
    if (this.filled < this.capacity) {
      this.filled++;
    }
  }

  clear(): void {
    this.writeIdx = 0;
    this.filled = 0;
  }

  /**
   * Copies entries in chronological order into `target` and returns the number of copied items.
   */
  copyTo(target: Float64Array): number {
    const count = Math.min(this.filled, target.length);
    if (count === 0) return 0;

    if (this.filled < this.capacity) {
      for (let i = 0; i < count; i++) {
        target[i] = this.data[i]!;
      }
      return count;
    }

    const start = (this.writeIdx - count + this.capacity) % this.capacity;
    for (let i = 0; i < count; i++) {
      target[i] = this.data[(start + i) % this.capacity]!;
    }
    return count;
  }

  toArray(): number[] {
    const out = new Array<number>(this.filled);
    if (this.filled < this.capacity) {
      for (let i = 0; i < this.filled; i++) {
        out[i] = this.data[i]!;
      }
      return out;
    }

    for (let i = 0; i < this.filled; i++) {
      out[i] = this.data[(this.writeIdx + i) % this.capacity]!;
    }
    return out;
  }
}

function nearestRank(sorted: Float64Array, count: number, percentile: number): number {
  const rank = Math.ceil((percentile / 100) * count);
  const idx = Math.min(count - 1, Math.max(0, rank - 1));
  return sorted[idx]!;
}

/**
 * Summarizes `count` samples from `values` using `scratch` for sorting (zero heap allocations).
 */
export function summarize(
  values: Float64Array,
  count: number,
  scratch: Float64Array,
): SummaryStats {
  if (count <= 0) {
    return {
      mean: Number.NaN,
      p50: Number.NaN,
      p95: Number.NaN,
      p99: Number.NaN,
      onePercentLowMs: Number.NaN,
      onePercentLowFps: Number.NaN,
      min: Number.NaN,
      max: Number.NaN,
      count: 0,
    };
  }

  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = values[i]!;
    scratch[i] = v;
    sum += v;
  }

  const view = scratch.subarray(0, count);
  view.sort();

  const worstCount = Math.max(1, Math.ceil(count * 0.01));
  let worstSum = 0;
  for (let i = count - worstCount; i < count; i++) {
    worstSum += view[i]!;
  }
  const onePercentLowMs = worstSum / worstCount;
  const onePercentLowFps = onePercentLowMs > 0 ? 1000 / onePercentLowMs : 0;

  return {
    mean: sum / count,
    p50: nearestRank(view, count, 50),
    p95: nearestRank(view, count, 95),
    p99: nearestRank(view, count, 99),
    onePercentLowMs,
    onePercentLowFps,
    min: view[0]!,
    max: view[count - 1]!,
    count,
  };
}
