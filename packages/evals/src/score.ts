import { isJsonValue, type JsonValue } from '@neburyx-kit/contracts';
import type { CaseLabel, Expectation, ExpectationKind } from './format.ts';
import { EvalError } from './error.ts';
import { jsonEqual } from './json-equal.ts';
import { scoreRanking, type Matcher, type RankingScore } from './ranking.ts';

export type Observation =
  | { readonly status: 'answered'; readonly value: JsonValue }
  | { readonly status: 'refused'; readonly cause: string }
  | { readonly status: 'failed'; readonly cause: string }
  | { readonly status: 'ranked'; readonly items: readonly JsonValue[] };

export type ObservedStatus = Observation['status'] | 'none';

/** Returns undefined when the observation is right, or the cause of the miss. */
export type Comparator = (expectation: Expectation, observation: Observation) => string | undefined;

export interface ScoreOptions {
  readonly compare?: Comparator;
  readonly matches?: Matcher;
}

export interface CaseScore {
  readonly caseId: string;
  readonly kind: ExpectationKind;
  readonly group?: string;
  readonly slices: readonly string[];
  readonly observed: ObservedStatus;
  /** Absent for a ranking expectation, which has figures and no verdict. */
  readonly verdict?: 'right' | 'miss';
  readonly cause?: string;
  /** For a refusal expectation: the causes it accepts, sorted; empty when any refusal is accepted. */
  readonly expectedCauses?: readonly string[];
  readonly ranking?: RankingScore;
}

const byCodeUnit = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** Orders two lists of causes element by element by code unit; a list that is a prefix of another comes first. */
function byLists(left: readonly string[], right: readonly string[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = byCodeUnit(left[index] ?? '', right[index] ?? '');
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

function checkObservation(observation: Observation): void {
  if (observation.status === 'answered' && !isJsonValue(observation.value)) throw new EvalError('not-json', 'the answered value is not a JSON value');
  if (observation.status === 'ranked' && !isJsonValue(observation.items)) throw new EvalError('not-json', 'the ranked items are not JSON values');
  if ((observation.status === 'refused' || observation.status === 'failed') && observation.cause === '') throw new EvalError('bad-observation', 'a cause is not empty');
}

const verdictOf = (cause: string | undefined): { verdict: 'right' | 'miss'; cause?: string } => (cause === undefined ? { verdict: 'right' } : { verdict: 'miss', cause });

function builtIn(expect: Expectation, observation: Observation): string | undefined {
  if (observation.status === 'ranked') return 'wrong-kind';
  if (expect.kind === 'value') {
    if (observation.status !== 'answered') return observation.cause;
    return jsonEqual(expect.value, observation.value) ? undefined : 'wrong-value';
  }
  if (observation.status === 'answered') return 'answered';
  if (observation.status === 'failed') return observation.cause;
  return expect.kind === 'refusal' && (expect.causes === undefined || expect.causes.includes(observation.cause)) ? undefined : observation.cause;
}

function compared(expect: Expectation, observation: Observation, options: ScoreOptions): string | undefined {
  if (options.compare === undefined || (observation.status !== 'answered' && observation.status !== 'refused')) return builtIn(expect, observation);
  let cause: string | undefined;
  try {
    cause = options.compare(expect, observation);
  } catch {
    throw new EvalError('bad-comparator', 'the comparator threw');
  }
  if (cause !== undefined && (typeof cause !== 'string' || cause === '')) throw new EvalError('bad-comparator', 'the comparator returned something that is not undefined or a cause');
  return cause;
}

/** Scores one case against its label. No observation is a miss with the cause `no-reply`. */
export function scoreCase(label: CaseLabel, observation: Observation | undefined, options: ScoreOptions = {}): CaseScore {
  if (observation !== undefined) checkObservation(observation);
  const base = { caseId: label.caseId, kind: label.expect.kind, ...(label.group === undefined ? {} : { group: label.group }), slices: [...(label.slices ?? [])], observed: observation?.status ?? ('none' as const) };
  if (label.expect.kind === 'ranking') {
    const items = observation?.status === 'ranked' ? observation.items : [];
    const ranking = scoreRanking(items, label.expect.relevant, { k: label.expect.k, caseId: label.caseId, ...(options.matches === undefined ? {} : { matches: options.matches }) });
    const cause = observation === undefined ? 'no-reply' : observation.status === 'ranked' ? undefined : observation.status === 'answered' ? 'wrong-kind' : observation.cause;
    return { ...base, ...(cause === undefined ? {} : { cause }), ranking };
  }
  const expected = label.expect.kind === 'refusal' ? { expectedCauses: [...(label.expect.causes ?? [])].sort(byCodeUnit) } : {};
  if (observation === undefined) return { ...base, ...expected, verdict: 'miss', cause: 'no-reply' };
  return { ...base, ...expected, ...verdictOf(compared(label.expect, observation, options)) };
}

export interface KindSummary {
  readonly kind: ExpectationKind;
  readonly cases: number;
  /** Absent for the ranking kind: its cases have figures (see `summarizeRanking`), not verdicts. */
  readonly right?: number;
  readonly missed?: number;
  readonly noReply: number;
  readonly causes: readonly { readonly cause: string; readonly count: number }[];
}

export interface RefusalGroupSummary {
  /** The accepted causes of the expectation, sorted; empty when any refusal was accepted. */
  readonly causes: readonly string[];
  readonly total: number;
  readonly right: number;
}

export interface ChecksSummary {
  readonly kinds: readonly KindSummary[];
  readonly refusals: readonly RefusalGroupSummary[];
}

const KIND_ORDER: readonly ExpectationKind[] = ['value', 'refusal', 'ranking'];

export function summarizeChecks(scores: readonly CaseScore[]): ChecksSummary {
  const kinds = KIND_ORDER.map((kind): KindSummary => {
    const own = scores.filter((score) => score.kind === kind);
    const causes = new Map<string, number>();
    for (const score of own) if (score.cause !== undefined) causes.set(score.cause, (causes.get(score.cause) ?? 0) + 1);
    return {
      kind,
      cases: own.length,
      ...(kind === 'ranking' ? {} : { right: own.filter((score) => score.verdict === 'right').length, missed: own.filter((score) => score.verdict === 'miss').length }),
      noReply: own.filter((score) => score.observed === 'none').length,
      causes: [...causes].sort(([left], [right]) => byCodeUnit(left, right)).map(([cause, count]) => ({ cause, count })),
    };
  });
  const groups = new Map<string, { causes: readonly string[]; total: number; right: number }>();
  for (const score of scores) {
    if (score.kind !== 'refusal') continue;
    const causes = score.expectedCauses ?? [];
    const key = JSON.stringify(causes);
    const entry = groups.get(key) ?? { causes, total: 0, right: 0 };
    entry.total += 1;
    if (score.verdict === 'right') entry.right += 1;
    groups.set(key, entry);
  }
  return { kinds, refusals: [...groups.values()].sort((left, right) => byLists(left.causes, right.causes)) };
}

/** The most misses a set may have: `floor(total × percent / 100)` in whole numbers. */
export function missBudget(total: number, percent: number): number {
  if (!Number.isSafeInteger(total) || total < 0) throw new EvalError('bad-budget', 'the total must be a whole number that is not negative');
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new EvalError('bad-budget', 'the percent must be a whole number from 0 to 100');
  if (total > Math.floor(Number.MAX_SAFE_INTEGER / 100)) throw new EvalError('bad-budget', 'the total is too large to take a percent of exactly');
  return Math.floor((total * percent) / 100);
}
