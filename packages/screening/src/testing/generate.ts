import type { MatchReason, ScreeningList, ScreeningQuery } from '../index.ts';

export interface GeneratedMatch {
  readonly entryId: string;
  readonly matcherId: string;
  readonly score: number;
  readonly reasons: readonly MatchReason[];
  readonly explanation: string;
}

export interface GeneratedCase {
  readonly id: string;
  /** What the query is: an exact copy written differently, the same words reordered, one edit away, an identifier, or a name that is nowhere on the list. */
  readonly kind: 'exact-name' | 'reordered-name' | 'edited-name' | 'exact-identifier' | 'absent-name' | 'absent-identifier';
  readonly query: ScreeningQuery;
  readonly threshold: number;
  /** The answers, in the order `screen` returns them, worked out by a plain reference computation that does not use the package's matchers. */
  readonly expected: readonly GeneratedMatch[];
}

export interface GeneratedSet {
  readonly seed: number;
  readonly list: ScreeningList;
  readonly cases: readonly GeneratedCase[];
}

export interface GenerateOptions {
  readonly seed: number;
  /** From 1 to 100000. */
  readonly entries: number;
  /** From 0 to 200. */
  readonly cases: number;
}

export const GENERATOR_MAX_ENTRIES = 100000;
export const GENERATOR_MAX_CASES = 200;

const STARTS = ['vra', 'zel', 'quo', 'kyn', 'mox', 'dre', 'pli', 'tha', 'xen', 'bro', 'gla', 'jux'];
const ENDS = ['dex', 'vok', 'zar', 'nyx', 'lum', 'rik', 'thal', 'mez', 'qua', 'vyn'];
const MIDDLES = ['', 'ko', 'ri', 'tu', 'ne'];

function mulberry(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/u).filter((word) => word !== '');
const plain = (text: string): string => words(text).join(' ');
const digits = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/gu, '');

/** A plain full-table edit distance: the reference the expected answers come from. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row.push(Math.min((previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1), (previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1));
    previous = row;
  }
  return previous[b.length] ?? 0;
}

const explanationOf = (reason: MatchReason): string => {
  if (reason.code === 'exact') return 'same value after normalization';
  if (reason.code === 'token-order') return 'same words in another order';
  return `differs by ${String(reason.detail)} ${reason.detail === 1 ? 'character' : 'characters'}`;
};

interface Candidate {
  readonly matcherId: string;
  readonly score: number;
  readonly reasons: readonly MatchReason[];
}

function nameCandidate(query: string, value: string): Candidate | undefined {
  const [q, v] = [plain(query), plain(value)];
  if (q === v) return { matcherId: 'exact', score: 1, reasons: [{ code: 'exact' }] };
  if (words(q).sort().join(' ') === words(v).sort().join(' ')) return { matcherId: 'token-set', score: 0.95, reasons: [{ code: 'token-order' }] };
  const d = distance(q, v);
  return d >= 1 && d <= 2 ? { matcherId: 'edit-distance', score: Math.round((1 - d / Math.max(q.length, v.length)) * 1000) / 1000, reasons: [{ code: 'edit-distance', detail: d }] } : undefined;
}

function expectedFor(list: ScreeningList, query: ScreeningQuery, threshold: number): GeneratedMatch[] {
  const found: GeneratedMatch[] = [];
  for (const entry of list.entries) {
    for (const term of query.names ?? []) {
      let best: Candidate | undefined;
      for (const name of entry.names) {
        const candidate = nameCandidate(term, name);
        if (candidate !== undefined && (best === undefined || candidate.score > best.score)) best = candidate;
      }
      if (best !== undefined && best.score >= threshold) found.push({ entryId: entry.entryId, matcherId: best.matcherId, score: best.score, reasons: best.reasons, explanation: best.reasons.map(explanationOf).join('; ') });
    }
    for (const term of query.identifiers ?? []) {
      const same = entry.identifiers.some((identifier) => identifier.kind === term.kind && digits(identifier.value) === digits(term.value));
      if (same) found.push({ entryId: entry.entryId, matcherId: 'exact', score: 1, reasons: [{ code: 'exact' }], explanation: explanationOf({ code: 'exact' }) });
    }
  }
  return found.sort((a, b) => b.score - a.score || (a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0));
}

/**
 * A list of invented names and serial numbers, and queries against it with their known answers. The same seed gives the same set. Names are built only from the syllable tables above, so no
 * name is a real person or organization.
 */
export function generateScreeningSet(options: GenerateOptions): GeneratedSet {
  if (!Number.isInteger(options.entries) || options.entries < 1 || options.entries > GENERATOR_MAX_ENTRIES) throw new RangeError('entries must be a whole number from 1 to 100000');
  if (!Number.isInteger(options.cases) || options.cases < 0 || options.cases > GENERATOR_MAX_CASES) throw new RangeError('cases must be a whole number from 0 to 200');
  const random = mulberry(options.seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const makeName = (): string => `${capital(pick(STARTS) + pick(ENDS))} ${capital(pick(STARTS) + pick(MIDDLES) + pick(MIDDLES) + pick(ENDS))}`;
  const used = new Set<string>();
  const entries = Array.from({ length: options.entries }, (_, index) => {
    let name = makeName();
    while (used.has(plain(name))) name = makeName();
    used.add(plain(name));
    const serial = `${pick(['kz', 'qv', 'xr'])}-${String(index).padStart(6, '0')}-${Math.floor(random() * 90 + 10)}`;
    return { entryId: `entry-${String(index + 1).padStart(6, '0')}`, names: [name], identifiers: [{ kind: 'serial', value: serial }] };
  });
  const list: ScreeningList = { listId: 'generated-list', version: `seed-${String(options.seed)}`, provenance: { source: 'Generated for tests: invented names only', publishedAt: '2026-01-01' }, entries };
  const cases: GeneratedCase[] = [];
  const kinds: GeneratedCase['kind'][] = ['exact-name', 'reordered-name', 'edited-name', 'exact-identifier', 'absent-name', 'absent-identifier'];
  for (let index = 0; index < options.cases; index += 1) {
    const kind = kinds[index % kinds.length] as GeneratedCase['kind'];
    const entry = entries[Math.floor(random() * entries.length)] as (typeof entries)[number];
    const name = entry.names[0] as string;
    const [first = '', last = ''] = name.split(' ');
    let query: ScreeningQuery;
    let threshold = 0.85;
    if (kind === 'exact-name') query = { names: [`${name.toUpperCase().replace(' ', ',  ')}.`] };
    else if (kind === 'reordered-name') query = { names: [`${last} ${first}`] };
    else if (kind === 'edited-name') {
      threshold = 0.8;
      const changed = last.slice(-1) === 'x' ? 'q' : 'x';
      query = { names: [`${first} ${last.slice(0, -1)}${changed}`] };
    } else if (kind === 'exact-identifier') query = { identifiers: [{ kind: 'serial', value: (entry.identifiers[0]?.value ?? '').toUpperCase().replace(/-/gu, ' ') }] };
    else if (kind === 'absent-identifier') query = { identifiers: [{ kind: 'serial', value: `zz-${String(900000 + index)}-00` }] };
    else {
      let candidate = `${capital(pick(STARTS) + pick(ENDS))} ${capital(pick(STARTS) + pick(MIDDLES) + pick(ENDS))} ${capital(pick(ENDS))}`;
      while (expectedFor(list, { names: [candidate] }, 0.5).length > 0) candidate = `${candidate}${pick(ENDS)}`;
      query = { names: [candidate] };
    }
    cases.push({ id: `case-${String(index + 1).padStart(3, '0')}`, kind, query, threshold, expected: expectedFor(list, query, threshold) });
  }
  return { seed: options.seed, list, cases };
}
