import type { Matcher, MatcherResult } from '../index.ts';

/** A pair the matcher's owner states the answer for. The strings are already normalized. */
export interface MatcherCase {
  readonly query: string;
  readonly candidate: string;
  readonly expect: 'match' | 'no-match';
}

export type MatcherFailureCode = 'invalid-matcher' | 'score-out-of-range' | 'reasons-missing' | 'not-deterministic' | 'threw' | 'case-disagrees';

export interface MatcherFailure {
  readonly code: MatcherFailureCode;
  /** The index of the probe pair, or of the owner case for `case-disagrees`. */
  readonly detail?: number;
}

export const MATCHER_PROBES: readonly (readonly [string, string])[] = [
  ['', ''],
  ['', 'alpha'],
  ['alpha', ''],
  ['alpha beta', 'alpha beta'],
  ['alpha beta', 'beta alpha'],
  ['alpha', 'alphb'],
  ['x'.repeat(256), 'x'.repeat(256)],
  ['x'.repeat(256), 'y'.repeat(256)],
];

const outcomeOf = (matcher: Matcher, query: string, candidate: string): { readonly threw: true } | { readonly threw: false; readonly result: MatcherResult | undefined } => {
  try {
    return { threw: false, result: matcher.compare(query, candidate) };
  } catch {
    return { threw: true };
  }
};

/**
 * Lists how a matcher fails its contract: an empty `id` or `version` or a kind that is not `name` or `identifier`; on a fixed set of probe pairs (empty text, equal and unequal text, 256 characters) an error
 * thrown, a score outside 0 to 1, a result with no reasons, or a different result on a second call; and each owner case the matcher answers the other way.
 */
export function matcherContractFailures(matcher: Matcher, cases: readonly MatcherCase[] = []): MatcherFailure[] {
  const failures: MatcherFailure[] = [];
  if (matcher.id === '' || matcher.version === '' || (matcher.kind !== 'name' && matcher.kind !== 'identifier')) failures.push({ code: 'invalid-matcher' });
  for (const [index, [query, candidate]] of MATCHER_PROBES.entries()) {
    const first = outcomeOf(matcher, query, candidate);
    if (first.threw) {
      failures.push({ code: 'threw', detail: index });
      continue;
    }
    const second = outcomeOf(matcher, query, candidate);
    if (second.threw || JSON.stringify(first.result) !== JSON.stringify(second.result)) failures.push({ code: 'not-deterministic', detail: index });
    const result = first.result;
    if (result === undefined) continue;
    if (!(typeof result.score === 'number' && result.score >= 0 && result.score <= 1)) failures.push({ code: 'score-out-of-range', detail: index });
    if (!Array.isArray(result.reasons) || result.reasons.length === 0) failures.push({ code: 'reasons-missing', detail: index });
  }
  for (const [index, owner] of cases.entries()) {
    const outcome = outcomeOf(matcher, owner.query, owner.candidate);
    if (outcome.threw || (outcome.result !== undefined) !== (owner.expect === 'match')) failures.push({ code: 'case-disagrees', detail: index });
  }
  return failures;
}
