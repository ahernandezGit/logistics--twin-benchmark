export interface Rng {
  next(): number;
  int(min: number, maxIncl: number): number;
  pick<T>(arr: readonly T[]): T;
}

function splitmix32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state ^ (state >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97);
    t ^= t >>> 15;
    return t >>> 0;
  };
}

/**
 * Deterministic PRNG using splitmix32 seeding and sfc32 generation.
 */
export function createRng(seed: number): Rng {
  const seeder = splitmix32(seed);
  let a = seeder();
  let b = seeder();
  let c = seeder();
  let d = seeder();

  const nextUint32 = (): number => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    const t = ((a + b) | 0) + d;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };

  const next = (): number => nextUint32() / 4294967296;

  const int = (min: number, maxIncl: number): number => {
    if (maxIncl < min) {
      throw new RangeError(`Invalid int range: [${min}, ${maxIncl}]`);
    }
    const span = maxIncl - min + 1;
    return min + Math.floor(next() * span);
  };

  const pick = <T>(arr: readonly T[]): T => {
    if (arr.length === 0) {
      throw new RangeError('Cannot pick from an empty array');
    }
    const item = arr[int(0, arr.length - 1)];
    if (item === undefined) {
      throw new RangeError('PRNG index out of bounds');
    }
    return item;
  };

  return { next, int, pick };
}
