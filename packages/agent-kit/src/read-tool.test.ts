import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { parseToolResult, type ToolDescriptor } from '@neburyx-kit/contracts';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { READS, createReadDispatch, createToolSet, createTurnBudget, runAgent, type ReadToolSpec } from './index.ts';
import { createMemoryReader } from './testing/index.ts';
import { answerOffer, baseOptions, controlOf } from '../test-support/loop-fixtures.ts';
import { OPERATION, OTHER_OPERATION, coverageOf, pageOf, scriptedReader } from '../test-support/read-fixtures.ts';

const descriptor: ToolDescriptor = {
  name: 'read_items',
  version: '1.0.0',
  kind: 'read',
  costClass: 'low',
  inputSchema: { type: 'object', properties: { limit: { type: 'integer' } }, required: ['limit'], additionalProperties: false },
  outputSchema: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'], additionalProperties: false },
};

function specOf(overrides: Partial<ReadToolSpec> = {}, seen: unknown[] = []): ReadToolSpec {
  return {
    descriptor,
    description: 'Reads items.',
    schema: z.strictObject({ limit: z.number().int() }),
    toParameters: (args) => ({ limit: args['limit'] }),
    toResult: (read) => {
      seen.push(read);
      const output = { count: read.elements.length };
      const citations = [{ kind: 'read', key: 'read-1' }] as const;
      return read.status === 'partial' ? { status: 'partial', output, citations: [...citations], omitted: read.notRead } : { status: 'ok', output, citations: [...citations] };
    },
    ...overrides,
  };
}

function dispatchOver(results: readonly unknown[], overrides: Partial<Parameters<typeof createReadDispatch>[0]> = {}) {
  const reader = scriptedReader(results);
  const dispatch = createReadDispatch({ operations: [OPERATION, OTHER_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { read_items: { operation: 'list_items' } }, maxPages: 1, ...overrides });
  return { reader, dispatch };
}

const okPage = (ids: readonly string[], extra: Record<string, unknown> = {}) => ({ status: 'ok', ...pageOf(ids), ...extra });

describe('a read tool built from a spec', () => {
  it('is accepted by the tool set when its tool has a binding to a registered operation', () => {
    const tool = dispatchOver([]).dispatch.tool(specOf());
    expect(tool).toBeDefined();
    if (tool !== undefined) expect(createToolSet().addStarter(tool).ok).toBe(true);
  });

  it('is not built when the tool has no binding or its operation is not registered, so it is not offered', () => {
    expect(dispatchOver([], { bindings: {} }).dispatch.tool(specOf())).toBeUndefined();
    expect(dispatchOver([], { bindings: { read_items: { operation: 'unregistered' } } }).dispatch.tool(specOf())).toBeUndefined();
    expect(dispatchOver([]).dispatch.tool(specOf({ descriptor: { name: 'read_items' } }))).toBeUndefined();
  });

  it('runs through the loop: the reader is called once with the bound operation, the mapping gets the read and the model reads the result', async () => {
    const seen: unknown[] = [];
    const { reader, dispatch } = dispatchOver([okPage(['a', 'b'])]);
    const tool = dispatch.tool(specOf({}, seen));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    const heard: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: { limit: 5 } }])
      .respond((messages) => {
        heard.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect(reader.requests).toEqual([{ operation: 'list_items', version: '1.0.0', parameters: { limit: 5 } }]);
    expect(seen).toHaveLength(1);
    expect(heard[0]).toContain('count');
  });

  it.each([
    ['a string where a number is asked', { limit: '5' }],
    ['a field the tool does not name', { limit: 5, query: 'free text' }],
    ['an operation of another registered operation', { limit: 5, operation: 'other_items' }],
  ])('stops %s before the reader, and the model reads a failed result', async (_name, args) => {
    const { reader, dispatch } = dispatchOver([okPage(['a'])]);
    const tool = dispatch.tool(specOf());
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    const text = await set.dispatch({ callId: 'c', name: 'read_items', args }, controlOf());
    expect(JSON.parse(text)).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.requests).toEqual([]);
  });

  it.each([
    [{ status: 'refused', code: 'not-allowed' }],
    [{ status: 'failed', code: 'source-down' }],
  ])('gives a read that is %j as the same tool result and never calls the mapping', async (result) => {
    const seen: unknown[] = [];
    const tool = dispatchOver([result]).dispatch.tool(specOf({}, seen));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: 'read_items', args: { limit: 5 } }, controlOf()))).toEqual(result);
    expect(seen).toEqual([]);
  });

  it('gives the mapping a read that stopped on budget with its coverage, notRead and continuation, and checks what the mapping returns', async () => {
    const seen: { status: string; continuation?: string }[] = [];
    const first = okPage(['a'], { continuation: 'c1' });
    const { dispatch } = dispatchOver([first, okPage(['b'])], { budget: createTurnBudget({ [READS]: 1 }), maxPages: 2 });
    const tool = dispatch.tool(specOf({}, seen));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    const result = parseToolResult(JSON.parse(await set.dispatch({ callId: 'c', name: 'read_items', args: { limit: 5 } }, controlOf())));
    expect(seen[0]).toMatchObject({ status: 'partial', continuation: 'c1', notRead: [{ code: 'budget' }], coverage: coverageOf() });
    expect(result.ok && result.value).toMatchObject({ status: 'partial', omitted: [{ code: 'budget' }] });
    const broken = dispatchOver([okPage(['a'])]).dispatch.tool(specOf({ toResult: () => ({ status: 'ok', output: { count: 'many' }, citations: [{ kind: 'read', key: 'k' }] }) }));
    const checked = createToolSet();
    if (broken !== undefined) checked.addStarter(broken);
    expect(JSON.parse(await checked.dispatch({ callId: 'c', name: 'read_items', args: { limit: 5 } }, controlOf()))).toEqual({ status: 'failed', code: 'output-mismatch' });
  });

  it('refuses parameters the mapping makes of the wrong type, and does not call the reader', async () => {
    const { reader, dispatch } = dispatchOver([okPage(['a'])]);
    const tool = dispatch.tool(specOf({ toParameters: () => ({ limit: '5' }) }));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: 'read_items', args: { limit: 5 } }, controlOf()))).toEqual({ status: 'refused', code: 'invalid-parameters' });
    expect(reader.requests).toEqual([]);
  });

  it('passes the continuation the mapping gives to the reader', async () => {
    const { reader, dispatch } = dispatchOver([okPage(['a'])]);
    const tool = dispatch.tool(specOf({ toContinuation: () => 'opaque-token' }));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    await set.dispatch({ callId: 'c', name: 'read_items', args: { limit: 5 } }, controlOf());
    expect(reader.requests[0]?.continuation).toBe('opaque-token');
  });

  it('serves a tool from the in-memory reader the kit ships', async () => {
    const reader = createMemoryReader({ list_items: () => ({ pages: [pageOf(['a']), pageOf(['b'])] }) });
    const dispatch = createReadDispatch({ operations: [OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { read_items: { operation: 'list_items' } }, maxPages: 2 });
    const tool = dispatch.tool(specOf());
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: 'read_items', args: { limit: 5 } }, controlOf()))).toMatchObject({ status: 'ok', output: { count: 2 } });
  });
});
