import { isJsonValue, type JsonValue } from '@neburyx-kit/contracts';
import { EvalError } from './error.ts';
import { ratioOf, type Ratio } from './ratio.ts';

export type Matcher = (item: JsonValue, relevantId: string, caseId: string) => boolean;

export interface RankingOptions {
  /** The cut-off: only the first `k` items count. */
  readonly k: number;
  /** Whether an item finds a relevant id. Without it an item matches an id only when it is that same string. */
  readonly matches?: Matcher;
  readonly caseId?: string;
}

export interface RankingScore {
  readonly k: number;
  readonly counted: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly relevantTotal: number;
  /** The relevant ids found, in the order they were found. */
  readonly found: readonly string[];
  readonly precision: Ratio;
  readonly recall: Ratio;
}

const sameString: Matcher = (item, relevantId) => typeof item === 'string' && item === relevantId;

/**
 * Judges an ordered list against the relevant ids. Only the first `k` items count. An item that matches a relevant id not yet found finds it (the first such id) and is a
 * true positive; every other counted item, an unmatched one or one that matches only ids already found, is a false positive.
 */
export function scoreRanking(items: readonly JsonValue[], relevant: readonly string[], options: RankingOptions): RankingScore {
  if (!Number.isSafeInteger(options.k) || options.k < 1) throw new EvalError('bad-k', 'k must be a whole number of at least 1');
  if (new Set(relevant).size !== relevant.length) throw new EvalError('duplicate-relevant-id', 'the relevant ids hold a repeat');
  if (!isJsonValue(items)) throw new EvalError('not-json', 'the ranked items are not JSON values');
  const matches = options.matches ?? sameString;
  if (options.matches !== undefined && options.caseId === undefined) throw new EvalError('bad-options', 'a matcher needs the case id');
  const caseId = options.caseId ?? '';
  const found: string[] = [];
  let truePositives = 0;
  const counted = items.slice(0, options.k);
  for (const item of counted) {
    const hit = relevant.find((id) => !found.includes(id) && matches(item, id, caseId));
    if (hit === undefined) continue;
    found.push(hit);
    truePositives += 1;
  }
  return {
    k: options.k,
    counted: counted.length,
    truePositives,
    falsePositives: counted.length - truePositives,
    relevantTotal: relevant.length,
    found,
    precision: ratioOf(truePositives, counted.length),
    recall: ratioOf(found.length, relevant.length),
  };
}

export interface RankingSummary {
  readonly cases: number;
  readonly counted: number;
  readonly truePositives: number;
  readonly relevantTotal: number;
  readonly found: number;
  readonly precision: Ratio;
  readonly recall: Ratio;
}

export function summarizeRanking(scores: readonly { readonly ranking?: RankingScore }[]): RankingSummary {
  const ranked = scores.flatMap((score) => (score.ranking === undefined ? [] : [score.ranking]));
  const sum = (pick: (score: RankingScore) => number): number => ranked.reduce((total, score) => total + pick(score), 0);
  const counted = sum((score) => score.counted);
  const truePositives = sum((score) => score.truePositives);
  const relevantTotal = sum((score) => score.relevantTotal);
  const found = sum((score) => score.found.length);
  return { cases: ranked.length, counted, truePositives, relevantTotal, found, precision: ratioOf(truePositives, counted), recall: ratioOf(found, relevantTotal) };
}
