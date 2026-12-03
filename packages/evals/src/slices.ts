import { EvalError } from './error.ts';

export interface Sliced {
  readonly group?: string;
  readonly slices: readonly string[];
}

/** Groups scores by slice name, in sorted order. A score in two slices is in both; a score with no slice is in none. */
export function bySlice<T extends Sliced>(scores: readonly T[]): { readonly slice: string; readonly scores: readonly T[] }[] {
  const slices = new Map<string, T[]>();
  for (const score of scores) {
    for (const name of new Set(score.slices)) {
      const own = slices.get(name) ?? [];
      own.push(score);
      slices.set(name, own);
    }
  }
  return [...slices].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([slice, own]) => ({ slice, scores: own }));
}

export interface SliceThresholds<T> {
  /** The fewest cases a slice needs to be judged. */
  readonly minCases: number;
  /** The fewest independent groups a slice needs to be more than indicative. */
  readonly minGroups: number;
  /** Which cases count; by default every one. */
  readonly counts?: (score: T) => boolean;
}

export interface SliceStatus {
  readonly cases: number;
  readonly groups: number;
  readonly casesWithoutGroup: number;
  /** False when the slice has fewer cases than `minCases`: its figures are not a judgement. */
  readonly judged: boolean;
  /** True when the slice has fewer groups than `minGroups`: its figures are not a measurement of the slice. */
  readonly indicative: boolean;
  readonly reasons: readonly ('too-few-cases' | 'too-few-groups')[];
}

const isThreshold = (value: number): boolean => Number.isSafeInteger(value) && value >= 1;

export function sliceStatus<T extends Sliced>(scores: readonly T[], thresholds: SliceThresholds<T>): SliceStatus {
  if (!isThreshold(thresholds.minCases) || !isThreshold(thresholds.minGroups)) throw new EvalError('bad-threshold', 'the thresholds must be whole numbers of at least 1');
  const counted = scores.filter((score) => thresholds.counts?.(score) ?? true);
  const groups = new Set(counted.flatMap((score) => (score.group === undefined ? [] : [score.group])));
  const judged = counted.length >= thresholds.minCases;
  const indicative = groups.size < thresholds.minGroups;
  return {
    cases: counted.length,
    groups: groups.size,
    casesWithoutGroup: counted.filter((score) => score.group === undefined).length,
    judged,
    indicative,
    reasons: [...(judged ? [] : (['too-few-cases'] as const)), ...(indicative ? (['too-few-groups'] as const) : [])],
  };
}
