import { SEARCH_ENTITIES } from '@neburyx-kit/agent-kit';
import { createMemoryReader } from '@neburyx-kit/agent-kit/testing';
import type { Reader } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { initialize, request, send } from './client.ts';
import { findThings, pageCoverage } from './fixture.ts';
import { createHost, fixtureReader } from './host.ts';

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });

async function started(options: Parameters<typeof createHost>[0] = {}) {
  const host = createHost(options);
  await initialize(host);
  return host;
}

const callRead = (host: Awaited<ReturnType<typeof started>>, args: unknown, id = 1) => send(host, request(id, 'tools/call', { name: 'search_entities', arguments: args }));

describe('arguments the tool does not accept', () => {
  it.each([
    ['an extra field named query', { property: 'alpha', value: 'red', query: 'MATCH (n) RETURN n' }],
    ['an extra field named operation', { property: 'alpha', value: 'red', operation: 'other' }],
    ['a limit', { property: 'alpha', value: 'red', limit: 1000 }],
    ['no value', { property: 'alpha' }],
    ['an empty value', { property: 'alpha', value: '' }],
    ['a property that is not searchable', { property: 'gamma', value: 'red' }],
    ['no arguments at all', undefined],
  ])('answers %s with an error result, and the reader is never asked', async (_name, args) => {
    const reader = fixtureReader();
    const host = await started({ reader });
    const reply = await send(host, request(1, 'tools/call', { name: 'search_entities', ...(args === undefined ? {} : { arguments: args }) }));
    expect(reply?.result).toMatchObject({ isError: true, structuredContent: { status: 'failed', code: 'invalid-arguments' } });
    expect(reader.log).toEqual([]);
  });

  it('refuses arguments that are present and not an object as invalid params', async () => {
    const reader = fixtureReader();
    const host = await started({ reader });
    for (const args of ['text', 5, [1], null]) expect((await callRead(host, args))?.error).toEqual({ code: -32602, message: 'Invalid params' });
    expect(reader.log).toEqual([]);
  });

  it('refuses a name the set does not offer, and a call with no string name, as invalid params', async () => {
    const reader = fixtureReader();
    const host = await started({ reader });
    for (const params of [{ name: 'expand', arguments: {} }, { arguments: {} }, { name: 4 }, 'search_entities', undefined]) expect((await send(host, request(1, 'tools/call', params)))?.error).toEqual({ code: -32602, message: 'Invalid params' });
    expect(reader.log).toEqual([]);
  });
});

describe('a valid search', () => {
  it('answers with the tool result unchanged and reads once, with only what the host fixed', async () => {
    const reader = fixtureReader();
    const host = await started({ reader });
    const reply = await callRead(host, { property: 'alpha', value: 'blue' });
    const fresh = createHost();
    const direct = JSON.parse(await fresh.toolSet.dispatch({ callId: 'x', name: 'search_entities', args: { property: 'alpha', value: 'blue' } }, control())) as unknown; // the shape of what the server wrote, checked by the assertions that follow
    const result = reply?.result as { content: { type: string; text: string }[]; structuredContent: { status: string; output: { nodes: unknown[] }; citations: unknown[]; coverage: unknown }; isError: boolean }; // the shape of what the server wrote, checked by the assertions that follow
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual(direct);
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
    expect(result.structuredContent.status).toBe('ok');
    expect(result.structuredContent.output.nodes).toHaveLength(findThings('alpha', 'blue').length);
    expect(result.structuredContent.citations.length).toBeGreaterThan(0);
    expect(reader.log).toHaveLength(1);
    const [read] = reader.log;
    expect(read?.operation).toBe(SEARCH_ENTITIES);
    expect(read?.version).toBe('1.0.0');
    expect(read?.parameters).toEqual({ property: 'alpha', value: 'blue' });
    expect(Object.keys(read ?? {}).sort()).toEqual(['limits', 'operation', 'parameters', 'version']);
  });

  it('keeps a result with nothing found honest: ok, no node, and a coverage citation', async () => {
    const host = await started();
    const result = (await callRead(host, { property: 'alpha', value: 'green' }))?.result as { structuredContent: { status: string; output: { nodes: unknown[] }; citations: { kind: string }[] }; isError: boolean }; // the shape of what the server wrote, checked by the assertions that follow
    expect(result.isError).toBe(false);
    expect(result.structuredContent.output.nodes).toEqual([]);
    expect(result.structuredContent.citations.map((citation) => citation.kind)).toContain('coverage');
  });

  it('serves thirty searches in a row', async () => {
    const host = await started();
    for (let index = 0; index < 30; index += 1) expect((await callRead(host, { property: 'beta', value: 'north' }, index + 1))?.result).toMatchObject({ isError: false });
  });
});

describe('a read that does not finish or does not happen', () => {
  it('keeps a read stopped at the page limit partial, with what was left out and the labels the library gave', async () => {
    const pages = Array.from({ length: 7 }, (_unused, index) => ({ elements: findThings('alpha', 'red').slice(index, index + 1), coverage: pageCoverage() }));
    const reader = createMemoryReader({ [SEARCH_ENTITIES]: () => ({ pages }) });
    const host = await started({ reader });
    const direct = createHost({ reader: createMemoryReader({ [SEARCH_ENTITIES]: () => ({ pages }) }) });
    const expected = JSON.parse(await direct.toolSet.dispatch({ callId: 'x', name: 'search_entities', args: { property: 'alpha', value: 'red' } }, control())) as { status: string; omitted: unknown[]; coverage: { retrieved: { quality: string } } }; // the shape of what the server wrote, checked by the assertions that follow
    const result = (await callRead(host, { property: 'alpha', value: 'red' }))?.result as { structuredContent: typeof expected; isError: boolean }; // the shape of what the server wrote, checked by the assertions that follow
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual(expected);
    expect(result.structuredContent.status).toBe('partial');
    expect(result.structuredContent.omitted.length).toBeGreaterThan(0);
  });

  it('answers a registered refusal of the reader as an error result with its code', async () => {
    const reader: Reader = { read: () => Promise.resolve({ status: 'refused', code: 'not-allowed' }) };
    const host = await started({ reader });
    expect((await callRead(host, { property: 'alpha', value: 'red' }))?.result).toMatchObject({ isError: true, structuredContent: { status: 'refused', code: 'not-allowed' } });
  });

  it('answers a reader that rejects with a fixed internal error that holds none of its text, and serves the next request', async () => {
    const reader: Reader = { read: () => Promise.reject(new Error('secret-detail-text')) };
    const host = await started({ reader });
    const reply = await callRead(host, { property: 'alpha', value: 'red' });
    expect(reply?.error).toEqual({ code: -32603, message: 'Internal error' });
    expect(JSON.stringify(reply)).not.toContain('secret-detail-text');
    expect((await send(host, request(2, 'ping')))?.result).toEqual({});
  });
});
