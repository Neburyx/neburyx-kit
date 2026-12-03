import { describe, expect, it } from 'vitest';
import { DEFAULT_SEED, parseSeed } from './seed.ts';

describe('the seed', () => {
  it.each(['-1', '1.5', 'abc', '4294967296', '', ' 7', '07', '1e3'])('refuses %j and names the range', (text) => {
    expect(() => parseSeed(text)).toThrow(/whole number from 0 to 4294967295/);
  });

  it('takes a whole number from 0 to the largest, and 42 when none is given', () => {
    expect(parseSeed(undefined)).toBe(DEFAULT_SEED);
    expect(DEFAULT_SEED).toBe(42);
    expect(parseSeed('7')).toBe(7);
    expect(parseSeed('0')).toBe(0);
    expect(parseSeed('4294967295')).toBe(4294967295);
  });
});
