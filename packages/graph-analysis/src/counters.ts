import type { Limits } from './limits.ts';

export interface Counters {
  step(count?: number): boolean;
  cycle(): boolean;
  readonly steps: () => number;
}

/** Counts steps and cycles against `maxSteps` and `maxCycles`; each answers false once its limit is passed. */
export function createCounters(limits: Limits): Counters {
  let steps = 0;
  let cycles = 0;
  return {
    step(count = 1) {
      steps += count;
      return steps <= limits.maxSteps;
    },
    cycle() {
      cycles += 1;
      return cycles <= limits.maxCycles;
    },
    steps: () => steps,
  };
}
