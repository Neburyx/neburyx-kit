import { describe, expect, it } from 'vitest';
import { checkScreeningList, parseScreeningList } from '../index.ts';
import { GENERATOR_MAX_CASES, GENERATOR_MAX_ENTRIES, generateScreeningSet } from './index.ts';

describe('the generator', () => {
  it('gives the same list, queries and answers for the same seed, and others for another seed', () => {
    const a = generateScreeningSet({ seed: 7, entries: 200, cases: 24 });
    expect(generateScreeningSet({ seed: 7, entries: 200, cases: 24 })).toEqual(a);
    expect(generateScreeningSet({ seed: 8, entries: 200, cases: 24 }).list).not.toEqual(a.list);
  });

  it('gives a valid list of distinct invented names with the seed in its version', () => {
    const { list } = generateScreeningSet({ seed: 3, entries: 500, cases: 0 });
    expect(parseScreeningList(list)).toEqual({ ok: true, value: list });
    expect(checkScreeningList(list)).toEqual([]);
    expect(new Set(list.entries.map((entry) => entry.names[0]?.toLowerCase())).size).toBe(500);
    expect(list.version).toBe('seed-3');
  });

  it('builds every name from the syllable tables only: two capitalized words of lower-case letters', () => {
    const { list } = generateScreeningSet({ seed: 11, entries: 300, cases: 0 });
    for (const entry of list.entries) expect(entry.names[0]).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/u);
  });

  it('makes cases of every kind', () => {
    const { cases } = generateScreeningSet({ seed: 5, entries: 50, cases: 12 });
    expect(new Set(cases.map((item) => item.kind))).toEqual(new Set(['exact-name', 'reordered-name', 'edited-name', 'exact-identifier', 'absent-name', 'absent-identifier']));
  });

  it('makes the largest list it allows, 100000 entries, all with distinct names', () => {
    const { list } = generateScreeningSet({ seed: 1, entries: GENERATOR_MAX_ENTRIES, cases: 0 });
    expect(list.entries).toHaveLength(GENERATOR_MAX_ENTRIES);
    expect(new Set(list.entries.map((entry) => entry.names[0]?.toLowerCase())).size).toBe(GENERATOR_MAX_ENTRIES);
  });

  it('refuses sizes outside its bounds', () => {
    expect(() => generateScreeningSet({ seed: 1, entries: 0, cases: 0 })).toThrow(RangeError);
    expect(() => generateScreeningSet({ seed: 1, entries: GENERATOR_MAX_ENTRIES + 1, cases: 0 })).toThrow(RangeError);
    expect(() => generateScreeningSet({ seed: 1, entries: 1, cases: GENERATOR_MAX_CASES + 1 })).toThrow(RangeError);
    expect(() => generateScreeningSet({ seed: 1, entries: 1, cases: 1.5 })).toThrow(RangeError);
  });
});
