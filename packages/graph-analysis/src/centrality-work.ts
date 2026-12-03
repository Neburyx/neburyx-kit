import type { AlgorithmContext } from './algorithm.ts';

/** The most units of work between two checkpoints. A starting figure, not a measured one. */
export const BATCH_UNITS = 256;

const at = <T>(list: readonly T[], index: number): T => {
  const found = list[index];
  if (found === undefined) throw new RangeError('a sort position is outside its list');
  return found;
};

export interface Work {
  /** Runs `body(from, to)` over `count` units in batches: each batch is charged first, then the checkpoint runs, then the batch is done. False when a batch could not be charged; nothing is done after that. */
  batches(count: number, body: (from: number, to: number) => void): Promise<boolean>;
  /** A stable merge sort in the same batches, one unit charged for each element moved in each pass. Null when a batch could not be charged. */
  sorted<T>(items: readonly T[], compare: (left: T, right: T) => number): Promise<T[] | null>;
  /** Charges units one at a time for a loop that cannot be cut into batches in advance; false once past `maxSteps`. Follow it with `due` and `pause`. */
  charge(units: number): boolean;
  /** True when 256 units or more were charged since the last checkpoint. */
  due(): boolean;
  /** The checkpoint after a charge that left `due` true. */
  pause(): Promise<void>;
  /** The last checkpoint of a run, after the output is built. */
  finish(): Promise<void>;
}

export function createWork(context: AlgorithmContext): Work {
  let pending = 0;
  const pause = async (): Promise<void> => {
    pending = 0;
    await context.checkpoint();
  };

  const batches: Work['batches'] = async (count, body) => {
    if (pending > 0) await pause();
    for (let from = 0; from < count; from += BATCH_UNITS) {
      const to = Math.min(count, from + BATCH_UNITS);
      if (!context.step(to - from)) return false;
      await pause();
      body(from, to);
    }
    return true;
  };

  const sorted: Work['sorted'] = async (items, compare) => {
    let source = [...items];
    let target = [...items];
    for (let width = 1; width < source.length; width *= 2) {
      let lo = 0;
      let mid = Math.min(width, source.length);
      let hi = Math.min(2 * width, source.length);
      let left = lo;
      let right = mid;
      const emit = (position: number): void => {
        if (left >= mid || (right < hi && compare(at(source, right), at(source, left)) < 0)) {
          target[position] = at(source, right);
          right += 1;
        } else {
          target[position] = at(source, left);
          left += 1;
        }
        if (position + 1 === hi) {
          lo = hi;
          mid = Math.min(lo + width, source.length);
          hi = Math.min(lo + 2 * width, source.length);
          left = lo;
          right = mid;
        }
      };
      const done = await batches(source.length, (from, to) => {
        for (let position = from; position < to; position += 1) emit(position);
      });
      if (!done) return null;
      [source, target] = [target, source];
    }
    return source;
  };

  return {
    batches,
    sorted,
    charge: (units) => {
      pending += units;
      return context.step(units);
    },
    due: () => pending >= BATCH_UNITS,
    pause,
    finish: pause,
  };
}
