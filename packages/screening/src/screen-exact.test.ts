import { describe, expect, it } from 'vitest';
import { run } from '../test-support/run.ts';
import { smallList } from '../test-support/lists.ts';

const list = smallList();

describe('screening a name exactly', () => {
  it('matches a name that normalizes to an entry name, with score 1, the reason exact and the list evidence', () => {
    const result = run([list], { names: ['MARVELO  quentrix'] });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toEqual({
      listId: 'list-a',
      version: '2026.1',
      provenance: { source: 'Invented test list', publishedAt: '2026-01-15' },
      entryId: 'e1',
      term: { kind: 'name', value: 'MARVELO  quentrix' },
      matchedValue: 'Marvelo Quentrix',
      matcher: { id: 'exact', version: '1.0.0' },
      score: 1,
      reasons: [{ code: 'exact' }],
      explanation: 'same value after normalization',
    });
    expect(result.matched).toEqual({ quality: 'exact', value: 1, scope: 'input' });
    expect(result.complete).toBe(true);
  });

  it('matches any name of an entry', () => {
    expect(run([list], { names: ['m quentrix'] }).matches.map((match) => match.matchedValue)).toEqual(['M. Quentrix']);
  });

  it('returns no match, an exact 0 and nothing else for a query that matches nothing', () => {
    const result = run([list], { names: ['Nobody Atall'], identifiers: [{ kind: 'serial', value: '999' }] });
    expect(result.matches).toEqual([]);
    expect(result.matched).toEqual({ quality: 'exact', value: 0, scope: 'input' });
  });

  it('does not match a name against a different name', () => {
    expect(run([list], { names: ['Marvelo'] }).matches).toEqual([]);
  });

  it('puts the evidence of each list on its own matches', () => {
    const other = smallList({ listId: 'list-b', version: '7', provenance: { source: 'Another invented list' } });
    const result = run([list, other], { names: ['Brivok Tanshel'] });
    expect(result.matches.map((match) => [match.listId, match.version, match.provenance.source])).toEqual([['list-a', '2026.1', 'Invented test list'], ['list-b', '7', 'Another invented list']]);
  });
});

describe('screening an identifier exactly', () => {
  it('matches the same kind and the same normalized value, however it is written', () => {
    const result = run([list], { identifiers: [{ kind: 'serial', value: '1-555-010-0142' }] });
    expect(result.matches.map((match) => [match.entryId, match.term, match.matchedValue, match.score])).toEqual([['e1', { kind: 'identifier', identifierKind: 'serial', value: '1-555-010-0142' }, '+1 (555) 010-0142', 1]]);
  });

  it('does not match the same value under another kind', () => {
    expect(run([list], { identifiers: [{ kind: 'mail', value: '5550100' }] }).matches).toEqual([]);
    expect(run([list], { identifiers: [{ kind: 'mail', value: 'quentrix@example.test' }] }).matches).toHaveLength(1);
  });

  it('returns a name and an identifier of one entry as two matches, in order of entry', () => {
    const result = run([list], { names: ['Zandria Holmeg'], identifiers: [{ kind: 'serial', value: '5550100' }] });
    expect(result.matches.map((match) => [match.entryId, match.term.kind])).toEqual([['e2', 'name'], ['e2', 'identifier']]);
    expect(result.matched).toEqual({ quality: 'exact', value: 2, scope: 'input' });
  });
});
