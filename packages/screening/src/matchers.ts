import { MAX_DISTANCE, boundedDistance } from './edit-distance.ts';

export type MatcherKind = 'name' | 'identifier';

export interface MatchReason {
  readonly code: string;
  readonly detail?: string | number;
}

export interface MatcherResult {
  /** From 0 to 1. */
  readonly score: number;
  /** At least one. */
  readonly reasons: readonly MatchReason[];
}

/** A pure comparison of two normalized strings: the query term and an entry's value. It returns nothing when the pair is not a match of its own kind. */
export interface Matcher {
  readonly id: string;
  readonly version: string;
  readonly kind: MatcherKind;
  compare(query: string, candidate: string): MatcherResult | undefined;
}

export const EXACT_REASON = 'exact';
export const TOKEN_ORDER_REASON = 'token-order';
export const EDIT_DISTANCE_REASON = 'edit-distance';
export const TOKEN_ORDER_SCORE = 0.95;

const exactOf = (kind: MatcherKind): Matcher => ({
  id: 'exact',
  version: '1.0.0',
  kind,
  compare: (query, candidate) => (query === candidate ? { score: 1, reasons: [{ code: EXACT_REASON }] } : undefined),
});

export const exactNameMatcher: Matcher = exactOf('name');
export const exactIdentifierMatcher: Matcher = exactOf('identifier');

/** The same words as the candidate, in another order. */
export const tokenSetMatcher: Matcher = {
  id: 'token-set',
  version: '1.0.0',
  kind: 'name',
  compare: (query, candidate) => {
    if (query === candidate) return undefined;
    const sorted = (text: string): string => text.split(' ').sort().join(' ');
    return sorted(query) === sorted(candidate) ? { score: TOKEN_ORDER_SCORE, reasons: [{ code: TOKEN_ORDER_REASON }] } : undefined;
  },
};

/** Names a distance of 1 or 2 apart: the score is one minus the distance over the longer length. */
export const editDistanceMatcher: Matcher = {
  id: 'edit-distance',
  version: '1.0.0',
  kind: 'name',
  compare: (query, candidate) => {
    const { distance } = boundedDistance(query, candidate, MAX_DISTANCE);
    if (distance === undefined || distance === 0) return undefined;
    const longer = Math.max(Array.from(query).length, Array.from(candidate).length);
    return { score: 1 - distance / longer, reasons: [{ code: EDIT_DISTANCE_REASON, detail: distance }] };
  },
};

export const DEFAULT_MATCHERS: readonly Matcher[] = [exactNameMatcher, tokenSetMatcher, editDistanceMatcher, exactIdentifierMatcher];
