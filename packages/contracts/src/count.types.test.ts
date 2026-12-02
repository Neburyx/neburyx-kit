import { describe, expectTypeOf, it } from 'vitest';
import type { CountLabel } from './count.ts';

describe('count label types', () => {
  it('requires a quality on every count', () => {
    expectTypeOf<CountLabel>().toHaveProperty('quality');
    expectTypeOf<CountLabel['quality']>().toEqualTypeOf<'exact' | 'estimated' | 'lowerBound' | 'unknown'>();
  });

  it('refuses a known quality without a value and an unknown quality with one', () => {
    // @ts-expect-error a known quality needs a value
    const noValue: CountLabel = { quality: 'exact', scope: 'input' };
    // @ts-expect-error an unknown count has no value
    const withValue: CountLabel = { quality: 'unknown', value: 1, scope: 'input' };
    expectTypeOf(noValue).toBeObject();
    expectTypeOf(withValue).toBeObject();
  });
});
