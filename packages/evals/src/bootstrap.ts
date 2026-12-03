import { EvalError } from './error.ts';
import { mersenneRandom } from './random.ts';
import { ratioOf, type Ratio } from './ratio.ts';
import type { CaseScore } from './score.ts';

export const MAX_RESAMPLES = 1000000;
export const DEFAULT_LOW_PERMILLE = 25;
export const DEFAULT_HIGH_PERMILLE = 975;

export type Metric = 'right' | 'recall' | 'precision';

export interface GroupTally {
  readonly group: string;
  readonly numerator: number;
  readonly denominator: number;
}

export interface BootstrapOptions {
  readonly seed: number;
  readonly resamples: number;
  readonly lowPermille?: number;
  readonly highPermille?: number;
}

export interface Interval {
  /** The rate over all groups. */
  readonly estimate: Ratio;
  readonly low: Ratio;
  readonly high: Ratio;
  readonly groups: number;
  /** The groups left out because their denominator is 0. */
  readonly excluded: readonly string[];
  readonly resamples: number;
  readonly seed: number;
  readonly lowPermille: number;
  readonly highPermille: number;
}

export interface Pair {
  readonly numerator: number;
  readonly denominator: number;
}

export interface PairedGroup {
  readonly group: string;
  readonly first: Pair;
  readonly second: Pair;
}

interface Fraction {
  readonly n: bigint;
  readonly d: bigint;
}

const gcd = (left: bigint, right: bigint): bigint => {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
};

const compare = (left: Fraction, right: Fraction): number => {
  const order = left.n * right.d - right.n * left.d;
  return order < 0n ? -1 : order > 0n ? 1 : 0;
};

function toRatio(fraction: Fraction): Ratio {
  const divisor = gcd(fraction.n, fraction.d) || 1n;
  const n = fraction.n / divisor;
  const d = fraction.d / divisor;
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < -BigInt(Number.MAX_SAFE_INTEGER) || d > BigInt(Number.MAX_SAFE_INTEGER)) throw new EvalError('too-large', 'an exact result does not fit in a safe whole number');
  return ratioOf(Number(n), Number(d));
}

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

function resolved(options: BootstrapOptions): { low: number; high: number } {
  if (!Number.isSafeInteger(options.resamples) || options.resamples < 1 || options.resamples > MAX_RESAMPLES) throw new EvalError('bad-resamples', 'resamples must be a whole number from 1 to 1000000');
  const low = options.lowPermille ?? DEFAULT_LOW_PERMILLE;
  const high = options.highPermille ?? DEFAULT_HIGH_PERMILLE;
  if (!Number.isInteger(low) || !Number.isInteger(high) || low < 0 || high > 1000 || low >= high) throw new EvalError('bad-permille', 'the permille values must be whole numbers from 0 to 1000 with low below high');
  return { low, high };
}

const rank = (resamples: number, permille: number): number => Math.min(resamples - 1, Math.max(0, Math.ceil((resamples * permille) / 1000) - 1));

/** One statistic over a draw of groups. Each group holds one or two pairs; with two, the statistic is the first rate minus the second. */
function run(groups: readonly { first: Pair; second?: Pair }[], options: BootstrapOptions, low: number, high: number): { estimate: Fraction; low: Fraction; high: Fraction } {
  const statistic = (indexes: readonly number[]): Fraction | undefined => {
    let n1 = 0n;
    let d1 = 0n;
    let n2 = 0n;
    let d2 = 0n;
    for (const index of indexes) {
      const group = groups[index];
      if (group === undefined) continue;
      n1 += BigInt(group.first.numerator);
      d1 += BigInt(group.first.denominator);
      if (group.second !== undefined) {
        n2 += BigInt(group.second.numerator);
        d2 += BigInt(group.second.denominator);
      }
    }
    if (groups[0]?.second === undefined) return d1 === 0n ? undefined : { n: n1, d: d1 };
    return d1 === 0n || d2 === 0n ? undefined : { n: n1 * d2 - n2 * d1, d: d1 * d2 };
  };
  const everyone = statistic(groups.map((_group, index) => index));
  if (everyone === undefined) throw new EvalError('undefined-metric', 'the rate has no denominator');
  const random = mersenneRandom(options.seed);
  const values: Fraction[] = [];
  for (let resample = 1; resample <= options.resamples; resample += 1) {
    const drawn = Array.from({ length: groups.length }, () => random.below(groups.length));
    const value = statistic(drawn);
    if (value === undefined) throw new EvalError('undefined-resample', 'a resample has no denominator', String(resample));
    values.push(value);
  }
  values.sort(compare);
  const lowest = values[rank(options.resamples, low)];
  const highest = values[rank(options.resamples, high)];
  if (lowest === undefined || highest === undefined) throw new EvalError('bad-resamples', 'the resamples hold no value at a rank');
  return { estimate: everyone, low: lowest, high: highest };
}

function checkSeed(options: BootstrapOptions): void {
  mersenneRandom(options.seed);
}

/**
 * A bootstrap over groups for a rate (the sum of numerators over the sum of denominators). Groups are sorted by id; one generator is seeded once and draws, for each resample,
 * as many group indexes as there are groups; the low and high values are read by nearest rank. A group with a zero denominator is left out and listed in `excluded`.
 */
export function groupedBootstrap(tallies: readonly GroupTally[], options: BootstrapOptions): Interval {
  checkSeed(options);
  const { low, high } = resolved(options);
  const ids = new Set<string>();
  for (const tally of tallies) {
    if (!isCount(tally.numerator) || !isCount(tally.denominator)) throw new EvalError('bad-tally', 'a tally needs a whole numerator and a whole denominator that are not negative', tally.group);
    if (ids.has(tally.group)) throw new EvalError('duplicate-group', 'a group appears twice', tally.group);
    ids.add(tally.group);
  }
  const sorted = [...tallies].sort((left, right) => (left.group < right.group ? -1 : left.group > right.group ? 1 : 0));
  const kept = sorted.filter((tally) => tally.denominator > 0);
  if (kept.length === 0) throw new EvalError('no-groups', 'no group has a denominator above 0');
  if (!Number.isSafeInteger(kept.reduce((total, tally) => total + tally.numerator, 0)) || !Number.isSafeInteger(kept.reduce((total, tally) => total + tally.denominator, 0))) throw new EvalError('too-large', 'the sums do not fit in a safe whole number');
  const result = run(kept.map((tally) => ({ first: { numerator: tally.numerator, denominator: tally.denominator } })), options, low, high);
  return {
    estimate: toRatio(result.estimate),
    low: toRatio(result.low),
    high: toRatio(result.high),
    groups: kept.length,
    excluded: sorted.filter((tally) => tally.denominator === 0).map((tally) => tally.group),
    resamples: options.resamples,
    seed: options.seed,
    lowPermille: low,
    highPermille: high,
  };
}

export interface PairedInterval extends Interval {
  /** True only when the low value is above 0. */
  readonly aboveZero: boolean;
}

/** The same bootstrap for the difference of two rates (first minus second) over the same groups: one draw of groups serves both, and each drawn group brings all its cases. */
export function pairedBootstrap(groups: readonly PairedGroup[], options: BootstrapOptions): PairedInterval {
  checkSeed(options);
  const { low, high } = resolved(options);
  const ids = new Set<string>();
  for (const item of groups) {
    for (const pair of [item.first, item.second]) {
      if (!isCount(pair.numerator) || !isCount(pair.denominator)) throw new EvalError('bad-tally', 'a tally needs a whole numerator and a whole denominator that are not negative', item.group);
    }
    if (ids.has(item.group)) throw new EvalError('duplicate-group', 'a group appears twice', item.group);
    ids.add(item.group);
  }
  const sorted = [...groups].sort((left, right) => (left.group < right.group ? -1 : left.group > right.group ? 1 : 0));
  const kept = sorted.filter((item) => item.first.denominator > 0 || item.second.denominator > 0);
  if (kept.length === 0) throw new EvalError('no-groups', 'no group has a denominator above 0');
  const result = run(kept, options, low, high);
  const lowRatio = toRatio(result.low);
  return {
    estimate: toRatio(result.estimate),
    low: lowRatio,
    high: toRatio(result.high),
    groups: kept.length,
    excluded: sorted.filter((item) => item.first.denominator === 0 && item.second.denominator === 0).map((item) => item.group),
    resamples: options.resamples,
    seed: options.seed,
    lowPermille: low,
    highPermille: high,
    aboveZero: lowRatio.numerator > 0,
  };
}

/** The numerator and denominator one case adds to a metric, or undefined when the metric does not apply to the case. */
export function caseTally(score: CaseScore, metric: Metric): Pair | undefined {
  if (metric === 'right') return score.verdict === undefined ? undefined : { numerator: score.verdict === 'right' ? 1 : 0, denominator: 1 };
  if (score.ranking === undefined) return undefined;
  return metric === 'recall' ? { numerator: score.ranking.found.length, denominator: score.ranking.relevantTotal } : { numerator: score.ranking.truePositives, denominator: score.ranking.counted };
}

export interface GroupTallies {
  readonly tallies: readonly GroupTally[];
  /** Cases left out: of a kind the metric does not apply to, or with no group and a zero denominator. */
  readonly skipped: number;
}

/** One tally per group: the sums of its cases' numerators and denominators for a metric. A case with no group and a positive denominator is refused. */
export function tallyByGroup(scores: readonly CaseScore[], metric: Metric): GroupTallies {
  const sums = new Map<string, { numerator: number; denominator: number }>();
  let skipped = 0;
  for (const score of scores) {
    const pair = caseTally(score, metric);
    if (pair === undefined) {
      skipped += 1;
      continue;
    }
    if (score.group === undefined) {
      if (pair.denominator === 0) {
        skipped += 1;
        continue;
      }
      throw new EvalError('case-without-group', 'a case with a denominator above 0 has no group', score.caseId);
    }
    const entry = sums.get(score.group) ?? { numerator: 0, denominator: 0 };
    entry.numerator += pair.numerator;
    entry.denominator += pair.denominator;
    sums.set(score.group, entry);
  }
  return { tallies: [...sums].map(([group, entry]) => ({ group, ...entry })), skipped };
}
