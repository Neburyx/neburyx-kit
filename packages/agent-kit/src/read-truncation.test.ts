import type { ProjectionNode, ReadResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { createReadDispatch, createTurnBudget } from './index.ts';
import { createMemoryReader } from './testing/index.ts';
import { OPERATION, coverageOf, scriptedReader } from '../test-support/read-fixtures.ts';

const cutNode = (id: string): ProjectionNode => ({
  ref: { sourceId: 'fixture', entityType: 'thing', stableId: id },
  values: [
    { key: 'note', state: 'present', dataClass: 'text', text: 'abcd', truncated: { limit: 4 } },
    { key: 'size', state: 'unavailable', truncated: { limit: 4 } },
    { key: 'plain', state: 'present', dataClass: 'text', text: 'ab' },
  ],
});
const valuesOf = (read: ReadResult): unknown[] => ('elements' in read ? read.elements.map((element) => element.values) : []);
const expected = (ids: readonly string[]): unknown[] => ids.map((id) => cutNode(id).values);

function dispatchOn(reader: Parameters<typeof createReadDispatch>[0]['reader'], maxPages: number) {
  return createReadDispatch({ operations: [OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { read_items: { operation: 'list_items' } }, maxPages });
}

describe('a value cut to a limit, through the read dispatch', () => {
  it('keeps the label on a single page, a merged run of pages and a partial page', async () => {
    const single = await dispatchOn(scriptedReader([{ status: 'ok', elements: [cutNode('a')], coverage: coverageOf() }]), 1).readThrough('read_items', { limit: 5 });
    expect(valuesOf(single)).toEqual(expected(['a']));
    const pages = [{ status: 'ok', elements: [cutNode('a')], coverage: coverageOf(), continuation: 'c1' }, { status: 'ok', elements: [cutNode('b')], coverage: coverageOf() }];
    const merged = await dispatchOn(scriptedReader(pages), 2).readThrough('read_items', { limit: 5 });
    expect(valuesOf(merged)).toEqual(expected(['a', 'b']));
    const partial = await dispatchOn(scriptedReader([{ status: 'partial', elements: [cutNode('c')], coverage: coverageOf(), notRead: [{ code: 'deadline' }] }]), 1).readThrough('read_items', { limit: 5 });
    expect(valuesOf(partial)).toEqual(expected(['c']));
  });

  it('keeps the label from the in-memory reader', async () => {
    const reader = createMemoryReader({ list_items: () => ({ pages: [{ elements: [cutNode('a')], coverage: coverageOf() }, { elements: [cutNode('b')], coverage: coverageOf() }] }) });
    const read = await dispatchOn(reader, 2).readThrough('read_items', { limit: 5 });
    expect(JSON.stringify(valuesOf(read))).toBe(JSON.stringify(expected(['a', 'b'])));
  });

  it('fails a page whose label has no limit, instead of dropping the label', async () => {
    const broken = { ref: { sourceId: 'fixture', entityType: 'thing', stableId: 'a' }, values: [{ key: 'note', state: 'present', dataClass: 'text', text: 'abcd', truncated: {} }] };
    const read = await dispatchOn(scriptedReader([{ status: 'ok', elements: [broken], coverage: coverageOf() }]), 1).readThrough('read_items', { limit: 5 });
    expect(read).toEqual({ status: 'failed', code: 'invalid-read-result' });
  });
});
