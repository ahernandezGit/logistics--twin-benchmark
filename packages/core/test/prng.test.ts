import { describe, expect, it } from 'vitest';
import { createRng } from '../src/prng';

describe('createRng', () => {
  it('produces identical sequence for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);

    const seqA = Array.from({ length: 5 }, () => a.next());
    const seqB = Array.from({ length: 5 }, () => b.next());

    expect(seqA).toEqual(seqB);
    expect(seqA).toMatchInlineSnapshot(`
      [
        0.8686135609168559,
        0.41595513583160937,
        0.33768315333873034,
        0.5103033822961152,
        0.8812672768253833,
      ]
    `);
  });

  it('produces different sequences for different seeds', () => {
    const a = createRng(42);
    const b = createRng(43);

    const seqA = Array.from({ length: 5 }, () => a.next());
    const seqB = Array.from({ length: 5 }, () => b.next());

    expect(seqA).not.toEqual(seqB);
  });

  it('respects inclusive integer bounds and values in [0, 1)', () => {
    const rng = createRng(1337);
    for (let i = 0; i < 200; i++) {
      const f = rng.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);

      const n = rng.int(3, 7);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(7);
      expect(Number.isInteger(n)).toBe(true);
    }
  });
});
