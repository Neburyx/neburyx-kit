export const MAX_SEED = 4294967295;

export interface Rng {
  /** The next whole number from 0 up to and including `max`. */
  upTo(max: number): number;
  /** A whole number from `min` to `max`, both included. */
  between(min: number, max: number): number;
  /** Lower-case hexadecimal text of the given length. */
  hex(length: number): string;
}

/** One small 32-bit mixer; the same seed always gives the same sequence. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const between = (min: number, max: number): number => min + (next() % (max - min + 1));
  return {
    upTo: (max) => between(0, max),
    between,
    hex: (length) => Array.from({ length }, () => between(0, 15).toString(16)).join(''),
  };
}

/** A stable 32-bit hash of a name, so each case draws from its own sequence and adding a case never moves another's. */
export function hashName(name: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) hash = Math.imul(hash ^ name.charCodeAt(index), 0x01000193) >>> 0;
  return hash;
}
