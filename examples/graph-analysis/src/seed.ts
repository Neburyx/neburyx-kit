import { MAX_SEED } from '@neburyx-kit/graph-fixtures';

export const DEFAULT_SEED = 42;

/** The seed a text names: a whole number from 0 to the generator's largest; no text means the default. */
export function parseSeed(text: string | undefined): number {
  if (text === undefined) return DEFAULT_SEED;
  const seed = /^(0|[1-9][0-9]*)$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(seed) || seed > MAX_SEED) throw new RangeError(`the seed must be a whole number from 0 to ${MAX_SEED}`);
  return seed;
}
