import { EvalError } from './error.ts';

const N = 624;
const M = 397;
const MAX_BELOW = 4294967295;

function initGenrand(state: Uint32Array, seed: number): void {
  state[0] = seed >>> 0;
  for (let index = 1; index < N; index += 1) {
    const previous = (state[index - 1] ?? 0) ^ ((state[index - 1] ?? 0) >>> 30);
    state[index] = (Math.imul(1812433253, previous) + index) >>> 0;
  }
}

function initByArray(state: Uint32Array, key: readonly number[]): void {
  initGenrand(state, 19650218);
  let i = 1;
  let j = 0;
  for (let step = Math.max(N, key.length); step > 0; step -= 1) {
    const previous = state[i - 1] ?? 0;
    state[i] = (((state[i] ?? 0) ^ Math.imul(previous ^ (previous >>> 30), 1664525)) + (key[j] ?? 0) + j) >>> 0;
    i += 1;
    j += 1;
    if (i >= N) {
      state[0] = state[N - 1] ?? 0;
      i = 1;
    }
    if (j >= key.length) j = 0;
  }
  for (let step = N - 1; step > 0; step -= 1) {
    const previous = state[i - 1] ?? 0;
    state[i] = (((state[i] ?? 0) ^ Math.imul(previous ^ (previous >>> 30), 1566083941)) - i) >>> 0;
    i += 1;
    if (i >= N) {
      state[0] = state[N - 1] ?? 0;
      i = 1;
    }
  }
  state[0] = 0x80000000;
}

export interface Random {
  /** A whole number from 0 up to but not including `n`, for `n` from 1 to 4294967295. */
  readonly below: (n: number) => number;
}

/**
 * A Mersenne Twister seeded as CPython's `random.Random(seed)` is for a whole number, whose `below(n)` draws as `randrange(n)` does: the bits of the next 32-bit word, again
 * until the number is below `n`. The draws are checked against vectors computed on CPython 3.9.6.
 */
export function mersenneRandom(seed: number): Random {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new EvalError('bad-seed', 'the seed must be a whole number that is not negative');
  const key: number[] = [];
  let rest = BigInt(seed);
  do {
    key.push(Number(rest & 0xffffffffn));
    rest >>= 32n;
  } while (rest > 0n);
  const state = new Uint32Array(N);
  initByArray(state, key);
  let index = N;

  const next = (): number => {
    if (index >= N) {
      for (let k = 0; k < N; k += 1) {
        const y = ((state[k] ?? 0) & 0x80000000) | ((state[(k + 1) % N] ?? 0) & 0x7fffffff);
        state[k] = ((state[(k + M) % N] ?? 0) ^ (y >>> 1) ^ ((y & 1) === 0 ? 0 : 0x9908b0df)) >>> 0;
      }
      index = 0;
    }
    let y = state[index] ?? 0;
    index += 1;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  };

  return {
    below(n: number): number {
      if (!Number.isSafeInteger(n) || n < 1 || n > MAX_BELOW) throw new EvalError('bad-draw', 'the draw range must be a whole number from 1 to 4294967295');
      const bits = 32 - Math.clz32(n);
      let drawn = next() >>> (32 - bits);
      while (drawn >= n) drawn = next() >>> (32 - bits);
      return drawn;
    },
  };
}
