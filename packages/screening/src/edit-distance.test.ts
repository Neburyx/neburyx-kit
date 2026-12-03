import { describe, expect, it } from 'vitest';
import { boundedDistance } from './index.ts';

describe('the bounded edit distance', () => {
  it('counts substitutions, insertions and deletions up to the bound', () => {
    expect(boundedDistance('marvelo', 'marvelo').distance).toBe(0);
    expect(boundedDistance('marvelo', 'marvelc').distance).toBe(1);
    expect(boundedDistance('marvelo', 'marvel').distance).toBe(1);
    expect(boundedDistance('marvelo', 'marvelous').distance).toBe(2);
    expect(boundedDistance('marvelo', 'marcelq').distance).toBe(2);
    expect(boundedDistance('', 'ab').distance).toBe(2);
  });

  it('returns no distance beyond the bound, and none when the lengths already differ by more', () => {
    expect(boundedDistance('marvelo', 'marcelqq').distance).toBeUndefined();
    expect(boundedDistance('marvelo', 'mar').distance).toBeUndefined();
    expect(boundedDistance('marvelo', 'mar')).toEqual({ distance: undefined, cells: 0 });
  });

  it('works on whole characters, not halves of a pair', () => {
    expect(boundedDistance('a😀b', 'a😁b').distance).toBe(1);
  });

  it('computes at most (2 × 2 + 1) × 256 cells for two names of 256 characters at distance 3 or more, with the same result every time', () => {
    const left = 'a'.repeat(256);
    const right = `${'a'.repeat(250)}bbbbbb`;
    const first = boundedDistance(left, right);
    expect(first.distance).toBeUndefined();
    expect(first.cells).toBeLessThanOrEqual(5 * 256);
    expect(boundedDistance(left, right)).toEqual(first);
  });
});
