import type { ToolResult } from '@neburyx-kit/contracts';
import { parseToolDescriptor } from '@neburyx-kit/contracts';
import type { ScreeningList } from '@neburyx-kit/screening';
import { describe, expect, it } from 'vitest';
import { SCREEN_LIST_DESCRIPTOR, createScreenListTool, createToolSet, type ToolRequest } from './index.ts';
import { controlOf } from '../test-support/loop-fixtures.ts';

const list = (listId: string, names: string[]): ScreeningList => ({
  listId,
  version: '2026.1',
  provenance: { source: `Invented ${listId}`, publishedAt: '2026-01-15' },
  entries: names.map((name, index) => ({ entryId: `${listId}-e${String(index + 1)}`, names: [name], identifiers: [{ kind: 'serial', value: `kz-${String(index + 1)}` }] })),
});
const lists = [list('list-a', ['Marvelo Quentrix', 'Zandria Holmeg']), list('list-b', ['Brivok Tanshel'])];
const request = (args: Record<string, unknown>): ToolRequest => ({ callId: 'call-1', name: 'screen_list', args });

function setOf(options: Parameters<typeof createScreenListTool>[0]): { set: ReturnType<typeof createToolSet>; calls: number } {
  const set = createToolSet();
  const tool = createScreenListTool(options);
  const seen = { set, calls: 0 };
  set.addStarter({ ...tool, run: (args, control) => { seen.calls += 1; return tool.run(args, control); } });
  return seen;
}
const dispatch = async (set: ReturnType<typeof createToolSet>, args: Record<string, unknown>): Promise<ToolResult> => JSON.parse(await set.dispatch(request(args), controlOf())) as ToolResult;

describe('the descriptor', () => {
  it('parses as kind screening, cost class medium, version 1.0.0, with a closed input object, and the set accepts it', () => {
    const parsed = parseToolDescriptor(SCREEN_LIST_DESCRIPTOR);
    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.value).toMatchObject({ name: 'screen_list', kind: 'screening', costClass: 'medium', version: '1.0.0', inputSchema: { additionalProperties: false } });
    expect(setOf({ lists }).set.offers().map((offer) => offer.name)).toEqual(['screen_list']);
  });
});

describe('arguments the contract refuses', () => {
  it.each([
    ['an unknown property', { names: ['A'], extra: 1 }],
    ['a raw query field', { query: 'MATCH (n) RETURN n' }],
    ['more than 10 names', { names: Array.from({ length: 11 }, (_, i) => `N${String(i)}`) }],
    ['more than 10 identifiers', { identifiers: Array.from({ length: 11 }, (_, i) => ({ kind: 'serial', value: String(i) })) }],
    ['a threshold over 1', { names: ['A'], threshold: 1.1 }],
    ['a threshold under 0', { names: ['A'], threshold: -1 }],
    ['a limit under 1', { names: ['A'], limit: 0 }],
    ['a limit over 100', { names: ['A'], limit: 101 }],
  ])('refuses %s with invalid-arguments and never runs the tool', async (_name, args) => {
    const seen = setOf({ lists });
    expect(await dispatch(seen.set, args)).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(seen.calls).toBe(0);
  });
});

describe('a name on the list', () => {
  it('gives an ok result whose matches carry the list identity, the entry, the matcher, the score and the reasons, with no citations', async () => {
    const result = await dispatch(setOf({ lists }).set, { names: ['quentrix marvelo'] });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.citations).toEqual([]);
    expect(result.output).toMatchObject({
      matched: { quality: 'exact', value: 1, scope: 'input' },
      complete: true,
      matches: [{ listId: 'list-a', version: '2026.1', provenance: { source: 'Invented list-a', publishedAt: '2026-01-15' }, entryId: 'list-a-e1', matcher: { id: 'token-set' }, score: 0.95, reasons: [{ code: 'token-order' }] }],
    });
  });

  it('screens only the named lists', async () => {
    const both = await dispatch(setOf({ lists }).set, { identifiers: [{ kind: 'serial', value: 'KZ 1' }] });
    expect(both.status === 'ok' && (both.output['matches'] as unknown[]).length).toBe(2);
    const one = await dispatch(setOf({ lists }).set, { identifiers: [{ kind: 'serial', value: 'KZ 1' }], listIds: ['list-b'] });
    expect(one.status === 'ok' && (one.output['matches'] as { listId: string }[]).map((match) => match.listId)).toEqual(['list-b']);
  });

  it('reads lists from a function each time it runs', async () => {
    let current = [lists[0] as ScreeningList];
    const seen = setOf({ lists: () => current });
    const first = await dispatch(seen.set, { names: ['Brivok Tanshel'] });
    expect(first.status === 'ok' && (first.output['matches'] as unknown[]).length).toBe(0);
    current = [...lists];
    const second = await dispatch(seen.set, { names: ['Brivok Tanshel'] });
    expect(second.status === 'ok' && (second.output['matches'] as unknown[]).length).toBe(1);
  });
});

describe('a result the limit or the budget cut', () => {
  const many = list('list-m', Array.from({ length: 30 }, () => 'Marvelo Quentrix'));

  it('is partial when matches go past the limit: not-returned is exact and nothing else is claimed', async () => {
    const result = await dispatch(setOf({ lists: [many] }).set, { names: ['Marvelo Quentrix'], limit: 20 });
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'not-returned', count: { quality: 'exact', value: 10, scope: 'not-retrieved' } }] });
    expect(result.status === 'partial' && (result.output['matches'] as unknown[]).length).toBe(20);
  });

  it('is partial with a lower bound and an unknown count when a run stopped', async () => {
    const result = await dispatch(setOf({ lists: [many], maxComparisons: 40 }).set, { names: ['Marvelo Quentrix'], limit: 1 });
    expect(result.status).toBe('partial');
    if (result.status !== 'partial') return;
    expect(result.output).toMatchObject({ complete: false, stoppedIn: 'list-m', scanned: 40, matched: { quality: 'lowerBound' } });
    expect(result.omitted.map((entry) => entry.code)).toEqual(['not-returned', 'not-compared']);
    expect(result.omitted[0]?.count).toMatchObject({ quality: 'lowerBound', scope: 'not-retrieved' });
    expect(result.omitted.map((entry) => entry.code)).toContain('not-compared');
    expect(result.omitted.find((entry) => entry.code === 'not-compared')?.count).toEqual({ quality: 'unknown', scope: 'not-retrieved' });
  });
});

describe('a refusal', () => {
  it('refuses with no-list-loaded and compares nothing when the host loaded no list', async () => {
    expect(await dispatch(setOf({ lists: [] }).set, { names: ['A'] })).toEqual({ status: 'refused', code: 'no-list-loaded' });
  });

  it('refuses with list-not-loaded when a named list is not loaded, even if another is', async () => {
    const seen = setOf({ lists });
    expect(await dispatch(seen.set, { names: ['Marvelo Quentrix'], listIds: ['other'] })).toEqual({ status: 'refused', code: 'list-not-loaded' });
    expect(await dispatch(seen.set, { names: ['Marvelo Quentrix'], listIds: ['list-a', 'other'] })).toEqual({ status: 'refused', code: 'list-not-loaded' });
  });

  it('refuses a query with no term with the engine code', async () => {
    expect(await dispatch(setOf({ lists }).set, { threshold: 0.9 })).toEqual({ status: 'refused', code: 'no-terms' });
  });
});
