import { GET_ELEMENTS, SEARCH_ENTITIES, TOOL_CALLS, createTurnBudget, type Budget } from '@neburyx-kit/agent-kit';
import { parseAuditEvent, type AuditEvent, type AuditSink, type Reader, type ReadResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { createMemorySink } from './audit.ts';
import { pageCoverage, refOf } from './fixture.ts';
import { createHost, fixtureReader, type Actor } from './host.ts';
import { LIST_RELATIONSHIPS } from './operations.ts';
import { play } from './play.ts';
import { search } from './script.ts';

const onlySearch: Actor = { id: 'actor-1', permitted: [SEARCH_ENTITIES] };
const getElements = { name: GET_ELEMENTS, args: { entities: [refOf('item-1')] } };
const listRelationships = { name: LIST_RELATIONSHIPS, args: { entity: refOf('item-1') } };
const controlOf = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const readerOf = (result: ReadResult): Reader => ({ read: () => Promise.resolve(result) });
const detailOf = (event: AuditEvent) => (event.detail.kind === 'model-call' ? undefined : event.detail);

describe('the permission check', () => {
  it('refuses a tool the actor may not use before anything is dispatched, spends a tool call for each and never calls the reader', async () => {
    const reader = fixtureReader();
    const spent: string[] = [];
    const real = createTurnBudget({});
    const budget: Budget = { ...real, spend: (dimension, amount) => { if (dimension === TOOL_CALLS) spent.push(dimension); return real.spend(dimension, amount); } };
    const host = createHost({ reader, actor: onlySearch, budget });
    const { heard } = await play([[getElements], [listRelationships]], { host, budget });
    expect(heard.join('\n')).toContain('not-permitted');
    expect(reader.log).toEqual([]);
    expect(spent).toHaveLength(2);
    expect(host.trace).toEqual(['permission', 'permission']);
  });

  it('returns the refusal as a tool result with the code not-permitted', async () => {
    const host = createHost({ actor: onlySearch });
    const text = await host.run({ callId: 'c', name: GET_ELEMENTS, args: { entities: [refOf('item-1')] } }, controlOf());
    expect(JSON.parse(text)).toEqual({ status: 'refused', code: 'not-permitted' });
  });
});

describe('the audit trail', () => {
  it('writes the operation-call event when the read returns, then the tool-call event, both valid, after the permission check and the dispatch', async () => {
    const sink = createMemorySink();
    const reader = fixtureReader();
    const host = createHost({ reader, sink });
    await play([[search('alpha', 'red')]], { host });
    expect(host.trace).toEqual(['permission', 'dispatch', 'read']);
    expect(reader.log).toHaveLength(1);
    expect(sink.events.map((event) => detailOf(event)?.kind)).toEqual(['operation-call', 'tool-call']);
    for (const event of sink.events) expect(parseAuditEvent(event).ok).toBe(true);
    expect(sink.events.map((event) => detailOf(event)?.name)).toEqual([SEARCH_ENTITIES, SEARCH_ENTITIES]);
    expect(sink.events.map((event) => detailOf(event)?.version)).toEqual(['1.0.0', '1.0.0']);
    expect(sink.events.map((event) => event.result)).toEqual(['success', 'success']);
  });

  it('audits a permission refusal as denied', async () => {
    const sink = createMemorySink();
    await play([[getElements]], { host: createHost({ actor: onlySearch, sink }) });
    expect(sink.events.map((event) => [detailOf(event)?.kind, detailOf(event)?.outcome, event.result, detailOf(event)?.code])).toEqual([['tool-call', 'denied', 'denied', 'not-permitted']]);
  });

  const outcomes: readonly (readonly [string, ReadResult, string, string])[] = [
    ['a refused read', { status: 'refused', code: 'not-allowed' }, 'refused', 'refused'],
    ['a failed read', { status: 'failed', code: 'source-down' }, 'failed', 'failed'],
    ['a partial read', { status: 'partial', elements: [], coverage: pageCoverage(), notRead: [{ code: 'timeout' }] }, 'partial', 'partial'],
  ];
  it.each(outcomes)('audits %s with the outcome the result has and no text of the call', async (_name, outcome, tool, result) => {
    const sink = createMemorySink();
    const host = createHost({ reader: readerOf(outcome), sink });
    await play([[search('alpha', 'secret-value')]], { host });
    expect(sink.events.map((event) => event.result)).toEqual([result, result]);
    expect(sink.events.map((event) => detailOf(event)?.outcome)).toEqual([tool, tool]);
    expect(JSON.stringify(sink.events)).not.toContain('secret-value');
  });

  it('writes no operation-call event for a read the registry refused, because it never reached the reader', async () => {
    const sink = createMemorySink();
    const host = createHost({ sink });
    expect(await host.dispatch.readThrough(SEARCH_ENTITIES, { property: 'alpha' })).toEqual({ status: 'refused', code: 'invalid-parameters' });
    expect(sink.events).toEqual([]);
  });

  it('ends the turn with the sink error when the sink rejects', async () => {
    const sink: AuditSink = { record: () => Promise.reject(new Error('sink down')) };
    await expect(play([[search('alpha', 'red')]], { host: createHost({ sink }) })).rejects.toThrow('sink down');
  });

  it('audits arguments that fail the tool schema as a failed call when the host dispatch is called directly, and not at all in the loop', async () => {
    const direct = createMemorySink();
    const host = createHost({ sink: direct });
    await host.run({ callId: 'c', name: SEARCH_ENTITIES, args: { property: 'alpha' } }, controlOf());
    expect(direct.events.map((event) => [detailOf(event)?.kind, detailOf(event)?.outcome, detailOf(event)?.code])).toEqual([['tool-call', 'failed', 'invalid-arguments']]);
    const looped = createMemorySink();
    await play([[{ name: SEARCH_ENTITIES, args: { property: 'alpha' } }]], { host: createHost({ sink: looped }) });
    expect(looped.events).toEqual([]);
  });

  it('keeps the other starter and host tools working for a permitted actor', async () => {
    const sink = createMemorySink();
    const host = createHost({ sink });
    const { run } = await play([[getElements], [listRelationships]], { host });
    expect(run.called.map((call) => call.name)).toEqual([GET_ELEMENTS, LIST_RELATIONSHIPS]);
    expect(sink.events.filter((event) => detailOf(event)?.kind === 'tool-call')).toHaveLength(2);
  });
});
