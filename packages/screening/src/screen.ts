import type { CountLabel } from '@neburyx-kit/contracts';
import { explain } from './explain.ts';
import { DEFAULT_MATCHERS, type MatchReason, type Matcher } from './matchers.ts';
import { MAX_LABEL_LENGTH, MAX_VALUE_LENGTH, type ScreeningList } from './list.ts';
import { normalizeIdentifier, normalizeName } from './normalize.ts';

export interface QueryIdentifier {
  readonly kind: string;
  readonly value: string;
}

export const DEFAULT_THRESHOLD = 0.85;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
export const DEFAULT_MAX_COMPARISONS = 1_000_000;
export const MAX_COMPARISONS_CEILING = 50_000_000;
export const MAX_QUERY_TERMS = 10;

export interface ScreeningQuery {
  readonly names?: readonly string[];
  readonly identifiers?: readonly QueryIdentifier[];
}

export interface ScreenOptions {
  /** A match needs a score of at least this, from 0 to 1, after rounding to 3 decimals. Default 0.85. */
  readonly threshold?: number;
  /** The most matches returned, 1 to 100. Default 20. */
  readonly limit?: number;
  /** The most matcher calls one run makes, 1 to 50,000,000. Default 1,000,000. */
  readonly maxComparisons?: number;
  readonly matchers?: readonly Matcher[];
}

export interface ScreenMatch {
  readonly listId: string;
  readonly version: string;
  readonly provenance: ScreeningList['provenance'];
  readonly entryId: string;
  /** The query term that matched: a name, or an identifier of a kind. */
  readonly term: { readonly kind: 'name' | 'identifier'; readonly identifierKind?: string; readonly value: string };
  /** The entry value that matched. */
  readonly matchedValue: string;
  readonly matcher: { readonly id: string; readonly version: string };
  readonly score: number;
  readonly reasons: readonly MatchReason[];
  readonly explanation: string;
}

export interface ScreenResult {
  /** At most `limit`, in order of score, then list, then entry. */
  readonly matches: readonly ScreenMatch[];
  /** How many matches the run found: `exact` when every comparison was made, `lowerBound` when the budget stopped the run. Matches past the limit are in this count and not in `matches`. */
  readonly matched: CountLabel;
  /** The matcher calls made. */
  readonly scanned: number;
  readonly complete: boolean;
  /** The list being scanned when the budget stopped the run. */
  readonly stoppedIn?: string;
}

export type ScreenRefusalCode = 'no-terms' | 'too-many-terms' | 'term-too-long' | 'empty-term' | 'threshold-out-of-range' | 'limit-out-of-range' | 'budget-out-of-range';

export type ScreenOutcome = { readonly ok: true; readonly value: ScreenResult } | { readonly ok: false; readonly code: ScreenRefusalCode };

const round = (score: number): number => Math.round(score * 1000) / 1000;
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const wholeBetween = (value: number, low: number, high: number): boolean => Number.isInteger(value) && value >= low && value <= high;

interface Term {
  readonly kind: 'name' | 'identifier';
  readonly identifierKind?: string;
  readonly value: string;
  readonly text: string;
}

function refusalOf(query: ScreeningQuery, options: ScreenOptions): ScreenRefusalCode | undefined {
  const names = query.names ?? [];
  const identifiers = query.identifiers ?? [];
  if (names.length === 0 && identifiers.length === 0) return 'no-terms';
  if (names.length > MAX_QUERY_TERMS || identifiers.length > MAX_QUERY_TERMS) return 'too-many-terms';
  if (names.some((name) => name.length > MAX_VALUE_LENGTH) || identifiers.some((id) => id.value.length > MAX_VALUE_LENGTH || id.kind.length > MAX_LABEL_LENGTH)) return 'term-too-long';
  if (names.some((name) => normalizeName(name).length === 0) || identifiers.some((id) => normalizeIdentifier(id.value) === '')) return 'empty-term';
  if (options.threshold !== undefined && !(options.threshold >= 0 && options.threshold <= 1)) return 'threshold-out-of-range';
  if (options.limit !== undefined && !wholeBetween(options.limit, 1, MAX_LIMIT)) return 'limit-out-of-range';
  if (options.maxComparisons !== undefined && !wholeBetween(options.maxComparisons, 1, MAX_COMPARISONS_CEILING)) return 'budget-out-of-range';
  return undefined;
}

/**
 * Screens a query against lists the host loaded and checked. Lists are scanned in the order given, entries in list order, and for each entry the query names against its names and then the query identifiers against its
 * identifiers. One comparison is one matcher call on one query term and one entry value. A refused query or option compares nothing: that includes a term with no letter or digit in it (`empty-term`).
 */
export function screen(lists: readonly ScreeningList[], query: ScreeningQuery, options: ScreenOptions = {}): ScreenOutcome {
  const refusal = refusalOf(query, options);
  if (refusal !== undefined) return { ok: false, code: refusal };
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const limit = options.limit ?? DEFAULT_LIMIT;
  const budget = options.maxComparisons ?? DEFAULT_MAX_COMPARISONS;
  const matchers = options.matchers ?? DEFAULT_MATCHERS;
  const terms: Term[] = [
    ...(query.names ?? []).map((value): Term => ({ kind: 'name', value, text: normalizeName(value).join(' ') })),
    ...(query.identifiers ?? []).map((id): Term => ({ kind: 'identifier', identifierKind: id.kind, value: id.value, text: normalizeIdentifier(id.value) })),
  ];
  const found: ScreenMatch[] = [];
  let scanned = 0;
  let stoppedIn: string | undefined;
  scan: for (const list of lists) {
    for (const entry of list.entries) {
      const names = entry.names.map((value) => ({ value, text: normalizeName(value).join(' ') }));
      for (const term of terms) {
        const candidates = term.kind === 'name' ? names : entry.identifiers.filter((id) => id.kind === term.identifierKind).map((id) => ({ value: id.value, text: normalizeIdentifier(id.value) }));
        const usable = matchers.filter((matcher) => matcher.kind === term.kind);
        let best: ScreenMatch | undefined;
        let stopped = false;
        for (const candidate of candidates) {
          for (const matcher of usable) {
            if (scanned >= budget) { stopped = true; break; }
            scanned += 1;
            const result = matcher.compare(term.text, candidate.text);
            if (result === undefined) continue;
            const score = round(result.score);
            if (best === undefined || score > best.score) {
              best = {
                listId: list.listId,
                version: list.version,
                provenance: list.provenance,
                entryId: entry.entryId,
                term: term.kind === 'name' ? { kind: 'name', value: term.value } : { kind: 'identifier', identifierKind: term.identifierKind ?? '', value: term.value },
                matchedValue: candidate.value,
                matcher: { id: matcher.id, version: matcher.version },
                score,
                reasons: result.reasons,
                explanation: explain(result.reasons),
              };
            }
          }
          if (stopped) break;
        }
        if (best !== undefined && best.score >= threshold) found.push(best);
        if (stopped) { stoppedIn = list.listId; break scan; }
      }
    }
  }
  found.sort((a, b) => b.score - a.score || compareText(a.listId, b.listId) || compareText(a.entryId, b.entryId));
  const complete = stoppedIn === undefined;
  const value: ScreenResult = {
    matches: found.slice(0, limit),
    matched: { quality: complete ? 'exact' : 'lowerBound', value: found.length, scope: 'input' },
    scanned,
    complete,
    ...(stoppedIn === undefined ? {} : { stoppedIn }),
  };
  return { ok: true, value };
}
