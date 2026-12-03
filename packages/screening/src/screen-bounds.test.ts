import { describe, expect, it } from 'vitest';
import type { ScreeningList } from './index.ts';
import { run } from '../test-support/run.ts';

const entryNamed = (index: number, name: string): ScreeningList['entries'][number] => ({ entryId: `e${String(index).padStart(3, '0')}`, names: [name], identifiers: [] });
const same = (count: number): ScreeningList => ({ listId: 'list-a', version: '1', provenance: { source: 'Invented test list' }, entries: Array.from({ length: count }, (_, index) => entryNamed(index, 'Marvelo Quentrix')) });

describe('the limit', () => {
  it('returns the limit in order, with the exact number of matches and the number left out stated', () => {
    const result = run([same(30)], { names: ['Marvelo Quentrix'] });
    expect(result.matches).toHaveLength(20);
    expect(result.matches.map((match) => match.entryId)).toEqual(Array.from({ length: 20 }, (_, index) => `e${String(index).padStart(3, '0')}`));
    expect(result.matched).toEqual({ quality: 'exact', value: 30, scope: 'input' });
    expect(result.matched.quality === 'exact' ? result.matched.value - result.matches.length : -1).toBe(10);
    expect(result.complete).toBe(true);
  });

  it('honours a smaller limit and the ceiling of 100', () => {
    expect(run([same(30)], { names: ['Marvelo Quentrix'] }, { limit: 3 }).matches).toHaveLength(3);
    expect(run([same(150)], { names: ['Marvelo Quentrix'] }, { limit: 100 }).matches).toHaveLength(100);
  });
});

describe('the comparison budget', () => {
  it('stops at the budget: not complete, the comparisons made, the list it was in and a lower bound', () => {
    const result = run([same(10)], { names: ['Marvelo Quentrix'] }, { maxComparisons: 7 });
    expect(result.complete).toBe(false);
    expect(result.scanned).toBe(7);
    expect(result.stoppedIn).toBe('list-a');
    expect(result.matched).toEqual({ quality: 'lowerBound', value: 3, scope: 'input' });
  });

  it('is complete when the run needs exactly the budget', () => {
    const result = run([same(2)], { names: ['Marvelo Quentrix'] }, { maxComparisons: 6 });
    expect(result.complete).toBe(true);
    expect(result.scanned).toBe(6);
    expect(result.stoppedIn).toBeUndefined();
    expect(result.matched.quality).toBe('exact');
  });

  it('keeps the match of an entry whose comparisons were cut off after it matched', () => {
    const result = run([same(3)], { names: ['Marvelo Quentrix'] }, { maxComparisons: 1 });
    expect(result.matches.map((match) => match.entryId)).toEqual(['e000']);
    expect(result.complete).toBe(false);
  });

  it('stops the same way on every run, and names the second list when the first was finished', () => {
    const second = { ...same(5), listId: 'list-b' };
    const first = (): ReturnType<typeof run> => run([same(2), second], { names: ['Marvelo Quentrix'] }, { maxComparisons: 9 });
    expect(first()).toEqual(first());
    expect(first().stoppedIn).toBe('list-b');
    expect(first().scanned).toBe(9);
  });
});

describe('several lists', () => {
  it('give each match its own list identity, in order of score, list and entry', () => {
    const a = same(1);
    const b = { ...same(1), listId: 'list-0', version: '9', provenance: { source: 'Another invented list' } };
    const result = run([a, b], { names: ['Marvelo Quentrix'] });
    expect(result.matches.map((match) => [match.listId, match.version, match.provenance.source])).toEqual([['list-0', '9', 'Another invented list'], ['list-a', '1', 'Invented test list']]);
  });
});
