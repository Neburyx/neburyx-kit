import { SEARCH_ENTITIES, SEARCH_ENTITIES_OPERATION, UNKNOWN_TOOL_TEXT, createExpandToolSpec, createReadDispatch, createSearchEntitiesSpec, createTurnBudget, runAgent, type ToolDispatch } from '@neburyx-kit/agent-kit';
import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, MAX_PAGES, createHost, fixtureReader } from './host.ts';
import { SEARCHABLE } from './fixture.ts';
import { scriptedModel, search, type Script } from './script.ts';

const controlOf = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });

/** Runs a script through the loop with a counting dispatch, and returns what the model heard on its last request. */
async function loop(script: Script, host = createHost()) {
  const heard: string[] = [];
  let dispatched = 0;
  const dispatch: ToolDispatch = (request, control) => {
    dispatched += 1;
    return host.run(request, control);
  };
  const run = await runAgent({ model: scriptedModel(script, heard), system: 'rules', user: 'question', tools: host.offers(), dispatch, control: controlOf(), maxCalls: 6, finalTool: 'answer', signal: new AbortController().signal });
  return { run, heard, dispatched: () => dispatched };
}

describe('a tool with no operation to serve it', () => {
  it('builds no tool for a tool name that has no binding (expand), so it is never added or offered', async () => {
    const host = createHost();
    expect(host.dispatch.tool(createExpandToolSpec({ recordCoverage: () => 'c1' }))).toBeUndefined();
    const { run } = await loop([[search('alpha', 'red')]], host);
    expect(run.offered.flat()).not.toContain('expand');
    expect(run.offered.flat()).toContain(SEARCH_ENTITIES);
  });

  it('builds no tool when the binding names an operation the host did not register', () => {
    const reader = fixtureReader();
    const dispatch = createReadDispatch({ operations: [SEARCH_ENTITIES_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { [SEARCH_ENTITIES]: { operation: 'unregistered' } } });
    expect(dispatch.tool(createSearchEntitiesSpec({ searchable: SEARCHABLE, recordCoverage: () => 'c1', pageSize: PAGE_SIZE, maxPages: MAX_PAGES }))).toBeUndefined();
  });

  it('answers a request for an unoffered tool with the fixed sentence in the loop and with the unknown-tool text from the set', async () => {
    const host = createHost();
    const { heard, dispatched } = await loop([[{ name: 'expand', args: {} }]], host);
    expect(heard.join('\n')).toContain('This tool is not available now.');
    expect(dispatched()).toBe(0);
    expect(await host.tools.dispatch({ callId: 'c', name: 'expand', args: {} }, controlOf())).toBe(UNKNOWN_TOOL_TEXT);
  });
});

describe('parameters the registered operation refuses', () => {
  it.each([
    ['a missing value', { property: 'alpha' }],
    ['an empty value', { property: 'alpha', value: '' }],
    ['a value over the bound', { property: 'alpha', value: 'x'.repeat(257) }],
  ])('refuses %s as invalid-parameters when the read is made directly, and never calls the reader', async (_name, parameters) => {
    const reader = fixtureReader();
    const host = createHost({ reader });
    expect(await host.dispatch.readThrough(SEARCH_ENTITIES, parameters)).toEqual({ status: 'refused', code: 'invalid-parameters' });
    expect(reader.log).toEqual([]);
  });

  it.each([
    ['a missing value', { property: 'alpha' }],
    ['an empty value', { property: 'alpha', value: '' }],
    ['a value over the bound', { property: 'alpha', value: 'x'.repeat(257) }],
  ])('refuses %s earlier in the loop, by the tool schema, so the host is not asked and the reader is not called', async (_name, args) => {
    const reader = fixtureReader();
    const { heard, dispatched } = await loop([[{ name: SEARCH_ENTITIES, args }]], createHost({ reader }));
    expect(heard.join('\n')).toContain('The arguments did not fit this tool.');
    expect(dispatched()).toBe(0);
    expect(reader.log).toEqual([]);
  });
});

describe('fields the model has no way to send', () => {
  it.each([['query', 'free text'], ['operation', 'other']])('refuses a field %s from the tool set as invalid-arguments and never calls the reader', async (field, value) => {
    const reader = fixtureReader();
    const host = createHost({ reader });
    const text = await host.tools.dispatch({ callId: 'c', name: SEARCH_ENTITIES, args: { property: 'alpha', value: 'red', [field]: value } }, controlOf());
    expect(JSON.parse(text)).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it('refuses the same field in the loop with the fixed sentence, and the host is not asked', async () => {
    const reader = fixtureReader();
    const { heard, dispatched } = await loop([[{ name: SEARCH_ENTITIES, args: { property: 'alpha', value: 'red', query: 'free text' } }]], createHost({ reader }));
    expect(heard.join('\n')).toContain('The arguments did not fit this tool.');
    expect(dispatched()).toBe(0);
    expect(reader.log).toEqual([]);
  });

  it('carries query-like text only as the value parameter', async () => {
    const reader = fixtureReader();
    await loop([[search('alpha', 'MATCH (n) RETURN n')]], createHost({ reader }));
    const [request] = reader.log;
    expect(Object.keys(request ?? {}).sort()).toEqual(['limits', 'operation', 'parameters', 'version']);
    expect(request?.parameters).toEqual({ property: 'alpha', value: 'MATCH (n) RETURN n' });
  });
});
