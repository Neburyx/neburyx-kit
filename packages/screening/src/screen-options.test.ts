import { describe, expect, it } from 'vitest';
import { screen } from './index.ts';
import { smallList } from '../test-support/lists.ts';

const code = (options: Parameters<typeof screen>[2]): string | undefined => {
  const outcome = screen([smallList()], { names: ['Brivok Tanshel'] }, options);
  return outcome.ok ? undefined : outcome.code;
};

describe('refusing an option before anything is compared', () => {
  it('refuses a limit under 1, over 100 or not whole, and accepts 1 and 100', () => {
    for (const limit of [0, -1, 101, 1.5, Number.NaN]) expect(code({ limit }), String(limit)).toBe('limit-out-of-range');
    expect(code({ limit: 1 })).toBeUndefined();
    expect(code({ limit: 100 })).toBeUndefined();
  });

  it('refuses a comparison budget under 1, over 50,000,000 or not whole, and accepts the ends', () => {
    for (const maxComparisons of [0, 50_000_001, 2.5, Number.NaN]) expect(code({ maxComparisons }), String(maxComparisons)).toBe('budget-out-of-range');
    expect(code({ maxComparisons: 1 })).toBeUndefined();
    expect(code({ maxComparisons: 50_000_000 })).toBeUndefined();
  });

  it('refuses a threshold outside 0 to 1 or not a number, and accepts 0 and 1', () => {
    for (const threshold of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) expect(code({ threshold }), String(threshold)).toBe('threshold-out-of-range');
    expect(code({ threshold: 0 })).toBeUndefined();
    expect(code({ threshold: 1 })).toBeUndefined();
  });
});
