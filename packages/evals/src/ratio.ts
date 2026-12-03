import { EvalError } from './error.ts';

/** A rate as two whole numbers. The numerator may be negative (a difference); the denominator is never negative, and 0 means the rate is undefined. */
export interface Ratio {
  readonly numerator: number;
  readonly denominator: number;
}

export function ratioOf(numerator: number, denominator: number): Ratio {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator < 0) throw new EvalError('bad-ratio', 'a ratio needs a whole numerator and a whole denominator that is not negative');
  return { numerator, denominator };
}

/** The quotient, or undefined when the denominator is 0: a rate with nothing to divide by is never 0 and never 1. */
export function ratioToNumber(ratio: Ratio): number | undefined {
  return ratio.denominator === 0 ? undefined : ratio.numerator / ratio.denominator;
}
