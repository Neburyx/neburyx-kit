import { createRng, hashName, MAX_SEED } from './rng.ts';
import { canonicalJson } from './canonical.ts';
import { aggregates } from './cases/aggregates.ts';
import { fields } from './cases/fields.ts';
import { intermediaryCases } from './cases/intermediaries.ts';
import { maskedValues } from './cases/masked-values.ts';
import { partialPage } from './cases/partial-page.ts';
import { sharedIdentifiers } from './cases/shared-identifiers.ts';
import type { CaseBuilder, FixtureSet } from './types.ts';

export type CaseListCode = 'empty-name' | 'duplicate-name';

/** A case list the generator refuses: a case with no name, or two cases with one name. */
export class CaseListError extends Error {
  readonly code: CaseListCode;

  constructor(code: CaseListCode, name: string) {
    super(code === 'empty-name' ? 'a fixture case needs a name' : `the fixture case name ${JSON.stringify(name)} is used twice`);
    this.name = 'CaseListError';
    this.code = code;
  }
}

/** The default cases, in sorted name order. */
export const defaultCases: readonly CaseBuilder[] = [aggregates, fields, ...intermediaryCases, maskedValues, partialPage, sharedIdentifiers].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/**
 * Generates one set of fixture cases from a seed: a whole number from 0 to 4294967295. Each case draws from its own sequence, derived from the seed and
 * its name, so the same seed always gives the same bytes and adding a case never changes another. The cases come out in the order of the list given.
 */
export function generate(seed: number, cases: readonly CaseBuilder[] = defaultCases): FixtureSet {
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) throw new RangeError(`the seed ${String(seed)} is not a whole number from 0 to ${MAX_SEED}`);
  const seen = new Set<string>();
  for (const entry of cases) {
    if (entry.name === '') throw new CaseListError('empty-name', entry.name);
    if (seen.has(entry.name)) throw new CaseListError('duplicate-name', entry.name);
    seen.add(entry.name);
  }
  return { seed, cases: cases.map((entry) => ({ name: entry.name, ...entry.build(createRng((seed ^ hashName(entry.name)) >>> 0)) })) };
}

/** The canonical text of a set: keys in a fixed order and no whitespace, so equal sets are equal bytes. */
export const serializeFixtureSet = (set: FixtureSet): string => canonicalJson(set);
