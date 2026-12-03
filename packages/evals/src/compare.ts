import { caseTally, pairedBootstrap, type BootstrapOptions, type Metric, type Pair, type PairedInterval } from './bootstrap.ts';
import { EvalError } from './error.ts';
import { ratioOf, type Ratio } from './ratio.ts';
import type { CaseScore } from './score.ts';
import { sliceStatus, type SliceStatus } from './slices.ts';

export interface ScoredRun {
  readonly setId: string;
  /** The hash of the set, when the host has one. When one run has it, both must. */
  readonly setHash?: string;
  readonly runId: string;
  readonly cases: readonly CaseScore[];
}

export interface CompareOptions extends BootstrapOptions {
  readonly metric: Metric;
  /** Compare only the cases that name this slice. */
  readonly slice?: string;
  /** With a slice, the thresholds for its status; without both, no status is returned. */
  readonly minCases?: number;
  readonly minGroups?: number;
}

export type CaseOutcomes =
  | { readonly kind: 'right'; readonly both: number; readonly onlyFirst: number; readonly onlySecond: number; readonly neither: number }
  | { readonly kind: 'rate'; readonly firstHigher: number; readonly secondHigher: number; readonly tied: number };

export interface Comparison {
  readonly metric: Metric;
  readonly first: Ratio;
  readonly second: Ratio;
  /** The first rate minus the second, exactly. */
  readonly difference: Ratio;
  readonly interval: Omit<PairedInterval, 'estimate'>;
  readonly outcomes: CaseOutcomes;
  /** Cases left out: of a kind the metric does not apply to, or with no denominator in either run and no group. */
  readonly skipped: number;
  readonly slice?: SliceStatus;
}

const sortedIds = (scores: readonly CaseScore[]): string[] => scores.map((score) => score.caseId).sort();

function pair(first: readonly CaseScore[], second: readonly CaseScore[]): [CaseScore, CaseScore][] {
  const mine = new Map(first.map((score) => [score.caseId, score] as const));
  const theirs = new Map(second.map((score) => [score.caseId, score] as const));
  const onlyFirst = [...mine.keys()].filter((id) => !theirs.has(id)).sort()[0];
  const onlySecond = [...theirs.keys()].filter((id) => !mine.has(id)).sort()[0];
  if (onlyFirst !== undefined || onlySecond !== undefined) {
    const parts = [...(onlySecond === undefined ? [] : [`missing in first: ${onlySecond}`]), ...(onlyFirst === undefined ? [] : [`missing in second: ${onlyFirst}`])];
    throw new EvalError('case-mismatch', 'the runs do not hold the same cases', parts.join('; '));
  }
  const repeated = (scores: readonly CaseScore[], own: ReadonlyMap<string, CaseScore>): string | undefined => (own.size === scores.length ? undefined : sortedIds(scores).find((id, index, ids) => ids[index + 1] === id));
  const repeat = repeated(first, mine) ?? repeated(second, theirs);
  if (repeat !== undefined) throw new EvalError('case-mismatch', 'a run holds a case twice', `repeated: ${repeat}`);
  const pairs: [CaseScore, CaseScore][] = [];
  for (const id of sortedIds(first)) {
    const one = mine.get(id);
    const two = theirs.get(id);
    if (one !== undefined && two !== undefined) pairs.push([one, two]);
  }
  return pairs;
}

/**
 * Compares two runs of one set on one metric, case by case: pairs the cases by id, takes each run's rate and their difference (first minus second) exactly, and a bootstrap
 * interval of the difference over groups, where one draw of groups serves both runs.
 */
export function compareRuns(first: ScoredRun, second: ScoredRun, options: CompareOptions): Comparison {
  if (first.setId !== second.setId || first.setHash !== second.setHash) throw new EvalError('set-mismatch', 'the runs are not of the same set');
  const paired = pair(first.cases, second.cases);
  for (const [one, two] of paired) {
    if (one.kind !== two.kind || (one.group ?? null) !== (two.group ?? null)) throw new EvalError(one.kind !== two.kind ? 'case-mismatch' : 'group-mismatch', 'a case differs between the runs', one.caseId);
    if (options.slice !== undefined && one.slices.includes(options.slice) !== two.slices.includes(options.slice)) throw new EvalError('slice-mismatch', 'a case is in the slice in one run only', one.caseId);
  }
  const wanted = options.slice;
  const chosen = wanted === undefined ? paired : paired.filter(([one]) => one.slices.includes(wanted));
  if (chosen.length === 0) throw new EvalError('no-cases', 'no case is in the slice');
  const sums = new Map<string, { first: { numerator: number; denominator: number }; second: { numerator: number; denominator: number } }>();
  const total = { first: { numerator: 0, denominator: 0 }, second: { numerator: 0, denominator: 0 } };
  let skipped = 0;
  let both = 0;
  let onlyFirst = 0;
  let onlySecond = 0;
  let neither = 0;
  let firstHigher = 0;
  let secondHigher = 0;
  let tied = 0;
  for (const [one, two] of chosen) {
    const a = caseTally(one, options.metric);
    const b = caseTally(two, options.metric);
    if (a === undefined || b === undefined) {
      skipped += 1;
      continue;
    }
    if (one.group === undefined) {
      if (a.denominator === 0 && b.denominator === 0) {
        skipped += 1;
        continue;
      }
      throw new EvalError('case-without-group', 'a case with a denominator above 0 has no group', one.caseId);
    }
    const entry = sums.get(one.group) ?? { first: { numerator: 0, denominator: 0 }, second: { numerator: 0, denominator: 0 } };
    entry.first.numerator += a.numerator;
    entry.first.denominator += a.denominator;
    entry.second.numerator += b.numerator;
    entry.second.denominator += b.denominator;
    sums.set(one.group, entry);
    total.first.numerator += a.numerator;
    total.first.denominator += a.denominator;
    total.second.numerator += b.numerator;
    total.second.denominator += b.denominator;
    if (a.denominator === 0 && b.denominator === 0) continue;
    if (options.metric === 'right') {
      if (a.numerator === 1 && b.numerator === 1) both += 1;
      else if (a.numerator === 1) onlyFirst += 1;
      else if (b.numerator === 1) onlySecond += 1;
      else neither += 1;
    } else {
      const order = a.numerator * b.denominator - b.numerator * a.denominator;
      if (a.denominator === 0 || b.denominator === 0) tied += 1;
      else if (order > 0) firstHigher += 1;
      else if (order < 0) secondHigher += 1;
      else tied += 1;
    }
  }
  if (total.first.denominator === 0 || total.second.denominator === 0) throw new EvalError('undefined-metric', 'a run has no denominator for the metric');
  const { estimate, ...interval } = pairedBootstrap(
    [...sums].map(([group, entry]) => ({ group, first: entry.first, second: entry.second })),
    options,
  );
  const slice =
    options.slice !== undefined && options.minCases !== undefined && options.minGroups !== undefined
      ? sliceStatus(chosen.map(([one]) => one), { minCases: options.minCases, minGroups: options.minGroups })
      : undefined;
  return {
    metric: options.metric,
    first: ratioOf(total.first.numerator, total.first.denominator),
    second: ratioOf(total.second.numerator, total.second.denominator),
    difference: estimate,
    interval,
    outcomes: options.metric === 'right' ? { kind: 'right', both, onlyFirst, onlySecond, neither } : { kind: 'rate', firstHigher, secondHigher, tied },
    skipped,
    ...(slice === undefined ? {} : { slice }),
  };
}
