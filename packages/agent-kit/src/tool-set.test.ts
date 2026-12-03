import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { createToolSet, runAgent, UNKNOWN_TOOL_TEXT, type ToolRequest, type ToolWrapper } from './index.ts';
import { answerOffer, baseOptions, controlOf } from '../test-support/loop-fixtures.ts';
import { INPUT_SCHEMA, descriptorOf, fixtureTool, okResult } from '../test-support/tool-fixtures.ts';

const request = (name: string, args: Record<string, unknown> = { item: 'a' }): ToolRequest => ({ callId: 'call-1', name, args });
const offeredNames = (set: ReturnType<typeof createToolSet>): string[] => set.offers().map((offer) => offer.name);

describe('one tool through the set', () => {
  it('refuses a tool whose descriptor fails the contract and leaves the set unchanged', () => {
    const set = createToolSet();
    const result = set.addStarter(fixtureTool('read_items', { descriptor: { name: 'read_items' } }));
    expect(result.ok).toBe(false);
    expect(set.offers()).toEqual([]);
  });

  it('offers the tool under its descriptor name and gives it a dispatch ID that is not that name', () => {
    const set = createToolSet();
    expect(set.addStarter(fixtureTool('read_items')).ok).toBe(true);
    const [offer] = set.offers();
    expect(offer?.name).toBe('read_items');
    expect(offer?.description).toBe('Reads read_items.');
    const [entry] = set.entries();
    expect(entry?.dispatchId).not.toBe('read_items');
    expect(entry?.offeredName).toBe('read_items');
  });

  it('runs the implementation with the validated arguments when the loop asks, and the model reads the rendered result', async () => {
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls }));
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: { item: 'a' } }])
      .respond((messages) => {
        seen.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect(calls).toEqual([{ item: 'a' }]);
    expect(run.called.map((entry) => entry.name)).toEqual(['read_items']);
    expect(seen[0]).toContain('found');
  });

  it('gives the model a failed result with a stable code when the result is not a contract result', async () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { result: () => ({ nonsense: true }) }));
    expect(JSON.parse(await set.dispatch(request('read_items'), controlOf()))).toEqual({ status: 'failed', code: 'invalid-result' });
  });

  it('gives the model a failed result when the output breaks the descriptor output schema', async () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { result: () => ({ ...okResult(), output: { found: 'many' } }) }));
    expect(JSON.parse(await set.dispatch(request('read_items'), controlOf()))).toEqual({ status: 'failed', code: 'output-mismatch' });
  });

  it('refuses arguments that do not fit before the implementation runs', async () => {
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls }));
    expect(JSON.parse(await set.dispatch(request('read_items', { item: 3 }), controlOf()))).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(calls).toEqual([]);
  });

  it('throws the error an implementation throws, as it was', async () => {
    const boom = new Error('boom');
    const set = createToolSet();
    set.addStarter({ ...fixtureTool('read_items'), run: () => Promise.reject(boom) });
    await expect(set.dispatch(request('read_items'), controlOf())).rejects.toBe(boom);
  });

  it('ends the turn with the thrown error and never shows it to the model', async () => {
    const boom = new Error('hidden');
    const set = createToolSet();
    set.addStarter({ ...fixtureTool('read_items'), run: () => Promise.reject(boom) });
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: { item: 'a' } }]).respond(new AIMessage('Done.'));
    await expect(runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch })).rejects.toBe(boom);
  });

  it('sends a request for a name it does not hold to the fallback, or tells the model it is not available', async () => {
    const seen: string[] = [];
    const withFallback = createToolSet({ fallback: (asked) => { seen.push(asked.name); return Promise.resolve('host answer'); } });
    expect(await withFallback.dispatch(request('host_intent'), controlOf())).toBe('host answer');
    expect(seen).toEqual(['host_intent']);
    expect(await createToolSet().dispatch(request('host_intent'), controlOf())).toBe(UNKNOWN_TOOL_TEXT);
  });

  it('gives every tool its own dispatch ID and refuses a host ID that is in use or looks like a tool name', () => {
    const set = createToolSet();
    expect(set.addStarter(fixtureTool('one'), { dispatchId: 'host-1' }).ok).toBe(true);
    expect(set.addStarter(fixtureTool('two')).ok).toBe(true);
    expect(set.addStarter(fixtureTool('three'), { dispatchId: 'host-1' })).toEqual({ ok: false, issues: [{ path: 'dispatchId', code: 'dispatch-id-in-use' }] });
    expect(set.addStarter(fixtureTool('three'), { dispatchId: 'three' })).toEqual({ ok: false, issues: [{ path: 'dispatchId', code: 'dispatch-id-invalid' }] });
    const ids = set.entries().map((entry) => entry.dispatchId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('host-1');
  });
});

describe('host tools beside the starter ones', () => {
  it('offers a host tool beside the starter tools under its own name', () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    set.addHost(fixtureTool('host_tool'));
    expect(offeredNames(set).sort()).toEqual(['host_tool', 'read_items']);
  });

  it('omits the starter tool by default when a host tool has its name, and runs the host tool', async () => {
    const starterCalls: Record<string, unknown>[] = [];
    const hostCalls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls: starterCalls }));
    set.addHost(fixtureTool('read_items', { calls: hostCalls }));
    expect(offeredNames(set)).toEqual(['read_items']);
    await set.dispatch(request('read_items'), controlOf());
    expect([starterCalls.length, hostCalls.length]).toEqual([0, 1]);
    expect(set.entries().find((entry) => entry.origin === 'starter')?.offeredName).toBeUndefined();
  });

  it('offers the starter tool under a unique alias with the alias choice, while the name still runs the host tool', async () => {
    const starterCalls: Record<string, unknown>[] = [];
    const hostCalls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addHost(fixtureTool('read_items', { calls: hostCalls }));
    set.addStarter(fixtureTool('read_items', { calls: starterCalls }), { onCollision: 'alias' });
    expect(offeredNames(set).sort()).toEqual(['read_items', 'read_items_starter']);
    await set.dispatch(request('read_items_starter'), controlOf());
    await set.dispatch(request('read_items'), controlOf());
    expect([starterCalls.length, hostCalls.length]).toEqual([1, 1]);
  });

  it('keeps a configured intent: a starter tool of its name is omitted and the request goes to the host fallback', async () => {
    const starterCalls: Record<string, unknown>[] = [];
    const seen: string[] = [];
    const set = createToolSet({ reserved: ['read_items'], fallback: (asked) => { seen.push(asked.name); return Promise.resolve('intent'); } });
    set.addStarter(fixtureTool('read_items', { calls: starterCalls }));
    expect(set.offers()).toEqual([]);
    expect(await set.dispatch(request('read_items'), controlOf())).toBe('intent');
    expect(starterCalls).toEqual([]);
    const aliased = createToolSet({ reserved: ['read_items'] });
    aliased.addStarter(fixtureTool('read_items'), { onCollision: 'alias' });
    expect(offeredNames(aliased)).toEqual(['read_items_starter']);
  });

  it('takes the next alias when one is held or reserved, and omits the tool when none can be used', () => {
    const set = createToolSet({ reserved: ['search_x_starter_2'] });
    set.addHost(fixtureTool('search_x'));
    set.addHost(fixtureTool('search_x_starter'));
    set.addStarter(fixtureTool('search_x'), { onCollision: 'alias' });
    expect(offeredNames(set)).toContain('search_x_starter_3');
    const long = 'a'.repeat(64);
    const tight = createToolSet();
    tight.addHost(fixtureTool(long));
    tight.addStarter(fixtureTool(long), { onCollision: 'alias' });
    expect(offeredNames(tight)).toEqual([long]);
    const crowded = createToolSet({ reserved: ['t', ...Array.from({ length: 9 }, (_, index) => `t_starter${index === 0 ? '' : `_${index + 1}`}`)] });
    crowded.addStarter(fixtureTool('t'), { onCollision: 'alias' });
    expect(crowded.offers()).toEqual([]);
  });

  it('refuses a second host tool under a name a host tool holds, and leaves the set unchanged', () => {
    const set = createToolSet();
    set.addHost(fixtureTool('host_tool'));
    expect(set.addHost(fixtureTool('host_tool'))).toEqual({ ok: false, issues: [{ path: 'name', code: 'duplicate-name' }] });
    expect(set.entries()).toHaveLength(1);
  });

  it('omits or aliases a starter tool when a host tool of its name is added later, and no dispatch ID is an offered name', () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'), { onCollision: 'alias' });
    expect(offeredNames(set)).toEqual(['read_items']);
    set.addHost(fixtureTool('read_items'));
    expect(offeredNames(set).sort()).toEqual(['read_items', 'read_items_starter']);
    const offered = new Set(offeredNames(set));
    for (const entry of set.entries()) expect(offered.has(entry.dispatchId)).toBe(false);
  });
});

describe('wrap and drop', () => {
  const log: string[] = [];
  const logging = (label: string): ToolWrapper => async (args, control, inner) => {
    log.push(`${label}:before`);
    const result = await inner(args, control);
    log.push(`${label}:after`);
    return result;
  };

  it('runs a wrapper before the tool, which runs only when the wrapper calls it', async () => {
    log.length = 0;
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls }));
    expect(set.wrap('read_items', logging('w')).ok).toBe(true);
    await set.dispatch(request('read_items'), controlOf());
    expect(log).toEqual(['w:before', 'w:after']);
    expect(calls).toHaveLength(1);
  });

  it('keeps the tool from running when the wrapper refuses', async () => {
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls }));
    set.wrap('read_items', () => Promise.resolve({ status: 'refused', code: 'not-allowed' }));
    expect(JSON.parse(await set.dispatch(request('read_items'), controlOf()))).toEqual({ status: 'refused', code: 'not-allowed' });
    expect(calls).toEqual([]);
  });

  it('runs a later wrapper outside an earlier one', async () => {
    log.length = 0;
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    set.wrap('read_items', logging('first'));
    set.wrap('read_items', logging('second'));
    await set.dispatch(request('read_items'), controlOf());
    expect(log).toEqual(['second:before', 'first:before', 'first:after', 'second:after']);
  });

  it('gives the model a failed result when a wrapper returns what the descriptor does not allow', async () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    set.wrap('read_items', () => Promise.resolve({ status: 'ok', output: { found: 'x' }, citations: [{ kind: 'read', key: 'k' }] }));
    expect(JSON.parse(await set.dispatch(request('read_items'), controlOf()))).toEqual({ status: 'failed', code: 'output-mismatch' });
  });

  it('does not offer or dispatch a dropped tool, and refuses to drop or wrap what the set does not hold', async () => {
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls }));
    expect(set.drop('read_items').ok).toBe(true);
    expect(set.offers()).toEqual([]);
    expect(await set.dispatch(request('read_items'), controlOf())).toBe(UNKNOWN_TOOL_TEXT);
    expect(calls).toEqual([]);
    const fallbackSet = createToolSet({ fallback: () => Promise.resolve('host') });
    expect(await fallbackSet.dispatch(request('read_items'), controlOf())).toBe('host');
    const refused = { ok: false, issues: [{ path: 'name', code: 'not-held' }] };
    expect(set.drop('read_items')).toEqual(refused);
    expect(set.wrap('read_items', logging('x'))).toEqual(refused);
    expect(set.drop('never_held')).toEqual(refused);
  });

  it('leaves the descriptor of a wrapped tool as it was', () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    const before = JSON.stringify(set.offers().map((offer) => [offer.name, offer.description]));
    set.wrap('read_items', logging('x'));
    expect(JSON.stringify(set.offers().map((offer) => [offer.name, offer.description]))).toBe(before);
  });
});

describe('typed inputs only', () => {
  it('refuses a descriptor whose input schema is not a closed object', () => {
    const { additionalProperties: _closed, ...open } = INPUT_SCHEMA;
    const set = createToolSet();
    expect(set.addStarter(fixtureTool('read_items', { descriptor: descriptorOf('read_items', { inputSchema: open }) }))).toEqual({ ok: false, issues: [{ path: 'inputSchema.additionalProperties', code: 'open-input' }] });
  });

  it('refuses a Zod schema that is not strict or names other properties', () => {
    const set = createToolSet();
    const loose = { ...fixtureTool('read_items'), schema: z.object({ item: z.string() }) };
    const other = { ...fixtureTool('read_items'), schema: z.strictObject({ other: z.string() }) };
    expect(set.addStarter(loose)).toEqual({ ok: false, issues: [{ path: 'schema', code: 'input-mismatch' }] });
    expect(set.addStarter(other)).toEqual({ ok: false, issues: [{ path: 'schema', code: 'input-mismatch' }] });
    expect(set.offers()).toEqual([]);
  });

  it('refuses a Zod schema that has no JSON Schema form to compare', () => {
    const dated = { ...fixtureTool('read_items'), schema: z.strictObject({ item: z.date() }) };
    expect(createToolSet().addStarter(dated)).toEqual({ ok: false, issues: [{ path: 'schema', code: 'input-mismatch' }] });
  });

  it('holds a closed typed schema', () => {
    expect(createToolSet().addStarter(fixtureTool('read_items')).ok).toBe(true);
  });

  it('stops a request with an extra field before the host, through the loop', async () => {
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls }));
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: { item: 'a', raw: 'free text' } }]).respond(new AIMessage('Done.'));
    await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect(calls).toEqual([]);
  });
});
