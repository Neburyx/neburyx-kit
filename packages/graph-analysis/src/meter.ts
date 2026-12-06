import { createCounters } from './counters.ts';
import type { Limits } from './limits.ts';

export type StopCode = 'cancelled' | 'deadline';

/** Thrown by the context when a run must stop, and caught by the runner. An algorithm lets it through: swallowing it keeps a stopped run going. */
export class RunStopped extends Error {
  readonly code: StopCode;
  constructor(code: StopCode) {
    super(`the analysis stopped: ${code}`);
    this.name = 'RunStopped';
    this.code = code;
  }
}

/** The longest a cooperative algorithm runs between two yields to the event loop. */
export const YIELD_SLICE_MS = 10;

export interface Meter {
  step(count?: number): boolean;
  cycle(): boolean;
  checkpoint(): Promise<void>;
  /** Throws `RunStopped` when the signal is already aborted or the deadline has passed. */
  assertRunning(): void;
  readonly steps: () => number;
}

export interface MeterOptions {
  readonly limits: Limits;
  readonly signal?: AbortSignal | undefined;
  readonly clock: () => number;
  readonly startedAt?: number | undefined;
  readonly onProgress?: ((progress: { readonly steps: number }) => void) | undefined;
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export function createMeter(options: MeterOptions): Meter {
  const { limits, signal, clock, onProgress } = options;
  const deadlineAt = (options.startedAt ?? clock()) + limits.deadlineMs;
  const counters = createCounters(limits);
  let lastYield = clock();
  const assertRunning = (): void => {
    if (signal?.aborted === true) throw new RunStopped('cancelled');
    if (clock() >= deadlineAt) throw new RunStopped('deadline');
  };
  return {
    step: counters.step,
    cycle: counters.cycle,
    async checkpoint() {
      assertRunning();
      onProgress?.({ steps: counters.steps() });
      assertRunning();
      if (clock() - lastYield >= YIELD_SLICE_MS) {
        await yieldToEventLoop();
        lastYield = clock();
        assertRunning();
      }
    },
    assertRunning,
    steps: counters.steps,
  };
}
