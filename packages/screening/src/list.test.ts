import { describe, expect, it } from 'vitest';
import { checkScreeningList, parseScreeningList, type ScreeningList } from './index.ts';
import { smallList } from '../test-support/lists.ts';

const refusal = (input: unknown): { code: string; path: string }[] => {
  const parsed = parseScreeningList(input);
  if (parsed.ok) throw new Error('expected a refusal');
  return [...parsed.issues];
};
const entry = (index: number, names: string[] = ['A name']): ScreeningList['entries'][number] => ({ entryId: `e${index}`, names, identifiers: [] });

describe('reading a list', () => {
  it('refuses a list with no source, no version or an identifier with no kind, as an invalid shape', () => {
    const noSource = { ...smallList(), provenance: {} };
    expect(refusal(noSource)).toEqual([{ code: 'invalid-shape', path: 'provenance.source' }]);
    const { version: _version, ...noVersion } = smallList();
    expect(refusal(noVersion)).toEqual([{ code: 'invalid-shape', path: 'version' }]);
    const noKind = smallList({ entries: [{ entryId: 'e1', names: ['A name'], identifiers: [{ value: '1' } as never] }] });
    expect(refusal(noKind)).toEqual([{ code: 'invalid-shape', path: 'entries.0.identifiers.0.kind' }]);
  });

  it('refuses an unknown field and a date that is not a date shape', () => {
    expect(refusal({ ...smallList(), extra: 1 })[0]?.code).toBe('invalid-shape');
    expect(refusal({ ...smallList(), provenance: { source: 's', publishedAt: 'June' } })[0]?.code).toBe('invalid-shape');
  });

  it('refuses 100001 entries and keeps 100000', () => {
    const entries = Array.from({ length: 100001 }, (_, index) => entry(index));
    expect(refusal(smallList({ entries }))).toEqual([{ code: 'too-many-entries', path: 'entries' }]);
    expect(parseScreeningList(smallList({ entries: entries.slice(0, 100000) })).ok).toBe(true);
  });

  it('refuses an entry with no names, 21 names or 21 identifiers', () => {
    expect(refusal(smallList({ entries: [entry(1, [])] }))).toEqual([{ code: 'too-many-values', path: 'entries.0.names' }]);
    expect(refusal(smallList({ entries: [entry(1, Array.from({ length: 21 }, (_, i) => `Name ${i}`))] }))).toEqual([{ code: 'too-many-values', path: 'entries.0.names' }]);
    const identifiers = Array.from({ length: 21 }, (_, i) => ({ kind: 'serial', value: String(i) }));
    expect(refusal(smallList({ entries: [{ entryId: 'e1', names: ['A name'], identifiers }] }))).toEqual([{ code: 'too-many-values', path: 'entries.0.identifiers' }]);
    expect(parseScreeningList(smallList({ entries: [entry(1, Array.from({ length: 20 }, (_, i) => `Name ${i}`))] })).ok).toBe(true);
  });

  it('refuses a name, identifier, list ID or version over its limit, and never repeats the value', () => {
    const long = 'x'.repeat(257);
    expect(refusal(smallList({ entries: [entry(1, [long])] }))).toEqual([{ code: 'value-too-long', path: 'entries.0.names.0' }]);
    expect(refusal(smallList({ entries: [{ entryId: 'e1', names: ['A'], identifiers: [{ kind: 'serial', value: long }] }] }))).toEqual([{ code: 'value-too-long', path: 'entries.0.identifiers.0.value' }]);
    expect(refusal(smallList({ listId: 'x'.repeat(129) }))).toEqual([{ code: 'value-too-long', path: 'listId' }]);
    expect(refusal(smallList({ version: 'x'.repeat(129) }))).toEqual([{ code: 'value-too-long', path: 'version' }]);
    expect(JSON.stringify(refusal(smallList({ entries: [entry(1, [long])] })))).not.toContain('xxxx');
    expect(parseScreeningList(smallList({ entries: [entry(1, ['x'.repeat(256)])] })).ok).toBe(true);
  });

  it('returns a valid list as it was', () => {
    const list = smallList();
    expect(parseScreeningList(list)).toEqual({ ok: true, value: list });
  });
});

describe('checking a list', () => {
  it('names a repeated entry and a value that normalizes to nothing, by place only', () => {
    const list = smallList({ entries: [entry(1), entry(1), { entryId: 'e2', names: ['!!!'], identifiers: [{ kind: 'serial', value: '---' }] }] });
    expect(checkScreeningList(list)).toEqual([
      { code: 'duplicate-entry', path: 'entries.1.entryId' },
      { code: 'empty-normalized-value', path: 'entries.2.names.0' },
      { code: 'empty-normalized-value', path: 'entries.2.identifiers.0.value' },
    ]);
  });

  it('finds nothing in a good list', () => {
    expect(checkScreeningList(smallList())).toEqual([]);
  });
});
