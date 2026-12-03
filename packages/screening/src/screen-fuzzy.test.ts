import { describe, expect, it } from 'vitest';
import { editDistanceMatcher, tokenSetMatcher, type ScreeningList } from './index.ts';
import { run } from '../test-support/run.ts';

const listOf = (listId: string, names: string[][]): ScreeningList => ({
  listId,
  version: '1',
  provenance: { source: 'Invented test list' },
  entries: names.map((entryNames, index) => ({ entryId: `e${index + 1}`, names: entryNames, identifiers: [] })),
});
const list = listOf('list-a', [['Marvelo Quentrix'], ['Zandria Holmeg'], ['Brivok']]);

describe('screening names that are not written the same way', () => {
  it('matches the same words in another order with the reason token-order, the score 0.95 and an explanation of it', () => {
    const [match] = run([list], { names: ['Quentrix, Marvelo'] }).matches;
    expect(match).toMatchObject({ entryId: 'e1', score: 0.95, reasons: [{ code: 'token-order' }], matcher: { id: 'token-set' }, explanation: 'same words in another order' });
  });

  it('matches a name one edit away with the distance, the score and an explanation that names the distance, when its score reaches the threshold', () => {
    expect(run([list], { names: ['Brivoc'] }).matches).toEqual([]);
    const [match] = run([list], { names: ['Brivoc'] }, { threshold: 0.8 }).matches;
    expect(match).toMatchObject({ entryId: 'e3', score: 0.833, reasons: [{ code: 'edit-distance', detail: 1 }], explanation: 'differs by 1 character' });
    const seven = run([listOf('l', [['marvelo']])], { names: ['marvelc'] }).matches[0];
    expect(seven).toMatchObject({ score: 0.857, explanation: 'differs by 1 character' });
  });

  it('gives a distance of 2 over 7 characters the score 0.714, which is not a match at the default threshold and is one at a lower threshold', () => {
    const seven = listOf('l', [['marvelo']]);
    expect(run([seven], { names: ['marcelq'] }).matches).toEqual([]);
    const [match] = run([seven], { names: ['marcelq'] }, { threshold: 0.7 }).matches;
    expect(match).toMatchObject({ score: 0.714, reasons: [{ code: 'edit-distance', detail: 2 }], explanation: 'differs by 2 characters' });
  });

  it('returns nothing for a distance of 3 or more, and for a score under the threshold', () => {
    const long = listOf('l', [['marvelo quentrix']]);
    expect(run([long], { names: ['marvelo quenxxxxx'] }, { threshold: 0 }).matches).toEqual([]);
    expect(run([long], { names: ['marvelo quentriz'] }).matches).toHaveLength(1);
    expect(run([list], { names: ['Brivoc'] }, { threshold: 0.9 }).matches).toEqual([]);
  });

  it('counts a score exactly at the threshold as a match', () => {
    expect(run([list], { names: ['Brivoc'] }, { threshold: 0.833 }).matches).toHaveLength(1);
    expect(run([list], { names: ['Brivoc'] }, { threshold: 0.834 }).matches).toHaveLength(0);
  });

  it('keeps the exact match for a term that an exact and a fuzzy matcher both reach, once per entry', () => {
    const result = run([list], { names: ['marvelo quentrix'] });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({ score: 1, matcher: { id: 'exact' } });
  });

  it('returns a match for each query term that reaches an entry', () => {
    const result = run([list], { names: ['marvelo quentrix', 'quentrix marvelo'] });
    expect(result.matches.map((match) => [match.term.value, match.score])).toEqual([['marvelo quentrix', 1], ['quentrix marvelo', 0.95]]);
  });

  it('gives equal scores in the order of list, then entry, the same on every run', () => {
    const other = listOf('list-0', [['Brivoc'], ['Brivod']]);
    const again = (): string[] => run([list, other], { names: ['Brivok'] }, { threshold: 0.8 }).matches.map((match) => `${String(match.score)}:${match.listId}:${match.entryId}`);
    expect(again()).toEqual(['1:list-a:e3', '0.833:list-0:e1', '0.833:list-0:e2']);
    expect(again()).toEqual(again());
  });
});

describe('the shipped fuzzy matchers', () => {
  it('give nothing for equal text or a different word set', () => {
    expect(tokenSetMatcher.compare('a b', 'a b')).toBeUndefined();
    expect(tokenSetMatcher.compare('a b', 'a c')).toBeUndefined();
    expect(editDistanceMatcher.compare('abc', 'abc')).toBeUndefined();
  });
});
