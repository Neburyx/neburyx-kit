import { describe, expect, it } from 'vitest';
import { mersenneRandom } from './index.ts';

// Six draws of random.Random(seed).randrange(n) for each n in turn, from one generator per seed, computed on CPython 3.9.6.
const VECTORS: Record<number, Record<number, number[]>> = {
  0: { 1: [0, 0, 0, 0, 0, 0], 2: [1, 1, 1, 0, 0, 1], 3: [0, 0, 2, 1, 2, 2], 7: [6, 4, 1, 2, 0, 5], 100: [9, 87, 42, 60, 71, 12], 1000: [362, 444, 323, 625, 655, 934] },
  1: { 1: [0, 0, 0, 0, 0, 0], 2: [1, 1, 0, 0, 1, 0], 3: [1, 1, 2, 0, 2, 1], 7: [2, 5, 6, 1, 4, 0], 100: [40, 3, 2, 3, 83, 69], 1000: [9, 961, 902, 390, 702, 221] },
  20261201: { 1: [0, 0, 0, 0, 0, 0], 2: [0, 0, 0, 0, 1, 0], 3: [1, 0, 2, 2, 0, 1], 7: [6, 1, 6, 4, 4, 4], 100: [82, 42, 76, 70, 92, 32], 1000: [404, 943, 478, 627, 593, 600] },
  4294967296: { 1: [0, 0, 0, 0, 0, 0], 2: [1, 0, 0, 0, 1, 1], 3: [1, 2, 1, 1, 1, 0], 7: [5, 0, 5, 2, 5, 1], 100: [71, 35, 45, 64, 19, 75], 1000: [525, 913, 521, 940, 186, 149] },
};

describe('the seeded generator', () => {
  for (const [seed, ranges] of Object.entries(VECTORS)) {
    it(`draws as CPython 3.9.6 does for seed ${seed}: six draws for each n in turn, from one generator`, () => {
      const random = mersenneRandom(Number(seed));
      for (const [n, draws] of Object.entries(ranges)) expect(draws.map(() => random.below(Number(n))), `n ${n}`).toEqual(draws);
    });
  }

  it('refuses a seed that is negative, fractional or above the largest safe whole number', () => {
    for (const seed of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) expect(() => mersenneRandom(seed)).toThrowError(expect.objectContaining({ code: 'bad-seed' }));
  });

  it('refuses a range below 1, not whole, or 4294967296 or above', () => {
    const random = mersenneRandom(1);
    for (const n of [0, -1, 2.5, 4294967296, Number.NaN]) expect(() => random.below(n)).toThrowError(expect.objectContaining({ code: 'bad-draw' }));
    expect(random.below(4294967295)).toBeLessThan(4294967295);
  });
});
