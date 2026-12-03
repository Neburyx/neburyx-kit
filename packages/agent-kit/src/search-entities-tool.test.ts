import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { checkToolResult, parseSentenceCitations, type Coverage, type Reader, type ReadRecord, type ToolResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_NODES, MAX_VALUE_LENGTH, READS, SEARCH_ENTITIES, searchEntitiesDescriptor, runAgent, createTurnBudget, type Budget } from './index.ts';
import { answerOffer, baseOptions, controlOf } from '../test-support/loop-fixtures.ts';
import { aggregateEdge, coverageOf, edgeOf, entityRef, nodeOf, pageOf, storedRef } from '../test-support/element-fixtures.ts';
import { exact, scriptedReader, unknown } from '../test-support/read-fixtures.ts';
import { SEARCHABLE, coverageStore, memoryFor, searchSetup } from '../test-support/search-fixtures.ts';

const descriptor = searchEntitiesDescriptor([...SEARCHABLE]);
const query = { property: 'alpha', value: 'v' };
const outputOf = (result: ToolResult) => (result.status === 'ok' || result.status === 'partial' ? result.output : undefined);
function outputRecord(result: ToolResult): Record<string, unknown> {
  const output = outputOf(result);
  if (typeof output === 'object' && output !== null) return Object.fromEntries(Object.entries(output));
  throw new Error('no output');
}
const continuationOf = (result: ToolResult): string => {
  const { continuation } = outputRecord(result);
  if (typeof continuation === 'string') return continuation;
  throw new Error('no continuation');
};
const nodesOf = (result: ToolResult): unknown[] => {
  const { nodes } = outputRecord(result);
  if (Array.isArray(nodes)) return nodes;
  throw new Error('no nodes');
};
const idsOf = (result: ToolResult): string[] => nodesOf(result).map((node) => JSON.stringify(node).match(/"stableId":"([^"]+)"/u)?.[1] ?? '');
const served = (...pages: Parameters<typeof pageOf>[0][]) => memoryFor(() => ({ pages: pages.map((page) => pageOf(page)) }));
const nodes = (count: number, prefix = 'n') => Array.from({ length: count }, (_unused, index) => nodeOf(`${prefix}${index}`));
const page = (elements: unknown[], extra: Record<string, unknown> = {}) => ({ status: 'ok', elements, coverage: coverageOf(), ...extra });

describe('a first search through the loop', () => {
  it('sends the bound operation with exactly the property and value and gives the model the node, cited', async () => {
    const reader = served([nodeOf('a')]);
    const { set } = searchSetup({ reader });
    const heard: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: SEARCH_ENTITIES, args: query }])
      .respond((messages) => {
        heard.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect(reader.log).toEqual([{ operation: SEARCH_ENTITIES, version: '1.0.0', parameters: query, limits: { pageSize: 5 } }]);
    expect(heard[0]).toContain('\\"stableId\\":\\"a\\"');
  });

  it('gives an ok result valid against the descriptor, with an element citation for the node', async () => {
    const { call } = searchSetup({ reader: served([nodeOf('a')]) });
    const result = await call(query);
    expect(result).toMatchObject({ status: 'ok', citations: [{ kind: 'element', ref: entityRef('a') }] });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')] });
    expect(checkToolResult(descriptor, result)).toEqual([]);
  });

  it.each(['x\' OR 1=1', 'MATCH (n) RETURN n'])('carries %s only as the value parameter', async (value) => {
    const reader = served([nodeOf('a')]);
    await searchSetup({ reader }).call({ property: 'alpha', value });
    const [request] = reader.log;
    expect(Object.keys(request ?? {}).sort()).toEqual(['limits', 'operation', 'parameters', 'version']);
    expect(request?.parameters).toEqual({ property: 'alpha', value });
  });

  it.each([
    ['an unlisted property', { property: 'gamma', value: 'v' }],
    ['no property', { value: 'v' }],
    ['an empty value', { property: 'alpha', value: '' }],
    ['a value over the bound', { property: 'alpha', value: 'x'.repeat(MAX_VALUE_LENGTH + 1) }],
    ['an astral value over the bound', { property: 'alpha', value: '\u{1F600}'.repeat(MAX_VALUE_LENGTH + 1) }],
    ['a query field', { ...query, query: 'free text' }],
    ['an operation field', { ...query, operation: 'other' }],
    ['a string where the property is expected', { property: ['alpha'], value: 'v' }],
  ])('refuses %s as invalid arguments and never calls the reader', async (_name, args) => {
    const reader = served([nodeOf('a')]);
    const { set } = searchSetup({ reader });
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: SEARCH_ENTITIES, args }, controlOf()))).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it.each([
    ['256 characters', 'x'.repeat(MAX_VALUE_LENGTH)],
    ['256 astral characters', '\u{1F600}'.repeat(MAX_VALUE_LENGTH)],
  ])('accepts %s and gives the reader the value', async (_name, value) => {
    const reader = served([nodeOf('a')]);
    expect((await searchSetup({ reader }).call({ property: 'alpha', value })).status).toBe('ok');
    expect(reader.log[0]?.parameters).toEqual({ property: 'alpha', value });
  });

  it('sends the page size the host fixed and offers no argument to raise it', async () => {
    const reader = served([nodeOf('a')]);
    await searchSetup({ reader, pageSize: 5, maxPages: 5 }).call(query);
    expect(reader.log[0]?.limits).toEqual({ pageSize: 5 });
  });
});

describe('paged search with its counts', () => {
  it('follows two pages at a page limit of 2 and says more is available with the continuation left', async () => {
    const pages = [1, 2, 3].map((index) => page([nodeOf(`n${index}`)], { continuation: `c${index}` }));
    const result = await searchSetup({ reader: scriptedReader(pages), pageSize: 1, maxPages: 2 }).call(query);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'more-available' }] });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('n1'), nodeOf('n2')], continuation: 'c2' });
  });

  it('reads the next batch when the model gives the continuation back, with no node lost or repeated', async () => {
    const reader = served(nodes(2, 'a'), nodes(2, 'b'), nodes(2, 'c'));
    const { call } = searchSetup({ reader, pageSize: 2, maxPages: 2 });
    const first = await call(query);
    const second = await call({ ...query, continuation: continuationOf(first) });
    expect(nodesOf(first)).toEqual([...nodes(2, 'a'), ...nodes(2, 'b')]);
    expect(outputOf(second)).toEqual({ nodes: nodes(2, 'c') });
    expect(second.status).toBe('ok');
    expect(reader.log[2]?.continuation).toBe(continuationOf(first));
    expect(reader.log[2]?.parameters).toEqual(query);
  });

  it('refuses a continuation given with another value, another property or a made-up string, with no node and no coverage recorded', async () => {
    const store = coverageStore();
    const reader = served(nodes(1, 'a'), nodes(1, 'b'));
    const { call } = searchSetup({ reader, pageSize: 1, maxPages: 1, recordCoverage: store.recordCoverage });
    const issued = continuationOf(await call(query));
    for (const args of [{ property: 'alpha', value: 'other' }, { property: 'beta', value: 'v' }]) {
      expect(await call({ ...args, continuation: issued })).toEqual({ status: 'refused', code: 'invalid-continuation' });
    }
    expect(await call({ ...query, continuation: 'made-up' })).toEqual({ status: 'refused', code: 'invalid-continuation' });
    expect(store.stored).toEqual([]);
  });

  it.each([
    ['exact', coverageOf({ retrieved: exact(0), notRetrieved: exact(0, 'not-retrieved') })],
    ['lowerBound', coverageOf({ notRetrieved: { quality: 'lowerBound', value: 3, scope: 'not-retrieved' } })],
    ['estimated', coverageOf({ notRetrieved: { quality: 'estimated', value: 9, scope: 'not-retrieved' } })],
    ['unknown', coverageOf({ retrieved: exact(0), notRetrieved: unknown('not-retrieved') })],
  ])('passes %s coverage through unchanged', async (_name, coverage: Coverage) => {
    const result = await searchSetup({ reader: scriptedReader([{ status: 'ok', elements: [nodeOf('a')], coverage }]) }).call(query);
    expect(result).toMatchObject({ status: 'ok', coverage });
  });

  it('is ok without a continuation when the read ends, and partial with more-available when uncounted elements leave one', async () => {
    expect(outputOf(await searchSetup({ reader: served([nodeOf('a')]) }).call(query))).not.toHaveProperty('continuation');
    const uncounted = page([nodeOf('a')], { continuation: 'c1', coverage: coverageOf({ uncounted: 1 }) });
    const result = await searchSetup({ reader: scriptedReader([uncounted, uncounted]), maxPages: 1, pageSize: 5 }).call(query);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'more-available' }] });
    expect(continuationOf(result)).toBe('c1');
  });

  it('records the coverage once for a result with no node, cites only that record and gives each empty result its own key', async () => {
    const store = coverageStore();
    const reader = served([]);
    const { call } = searchSetup({ reader, recordCoverage: store.recordCoverage });
    const first = await call(query);
    const second = await call(query);
    expect(store.stored).toHaveLength(2);
    expect(outputOf(first)).toEqual({ nodes: [], coverageKey: 'c1' });
    expect(outputOf(second)).toEqual({ nodes: [], coverageKey: 'c2' });
    const records: ReadRecord[] = [{ kind: 'coverage', key: 'c1', coverage: coverageOf() }];
    if (first.status !== 'ok') throw new Error('expected ok');
    expect(first.citations).toEqual([{ kind: 'coverage', key: 'c1' }]);
    expect(parseSentenceCitations({ citations: first.citations, reads: records }).ok).toBe(true);
  });

  it('passes the coverage of a page of nodes only through unchanged', async () => {
    const coverage = coverageOf({ retrieved: exact(0), notRetrieved: unknown('not-retrieved') });
    const result = await searchSetup({ reader: memoryFor(() => ({ pages: [{ elements: [nodeOf('a')], coverage }] })) }).call(query);
    expect(result).toMatchObject({ status: 'ok', coverage });
  });

  it('answers failed with invalid-coverage-key for a key that is not c and digits', async () => {
    const result = await searchSetup({ reader: served([]), recordCoverage: () => 'k1' }).call(query);
    expect(result).toEqual({ status: 'failed', code: 'invalid-coverage-key' });
  });

  it('cites each node and does not record coverage when the read has nodes', async () => {
    const store = coverageStore();
    const result = await searchSetup({ reader: served([nodeOf('a'), nodeOf('b')]), recordCoverage: store.recordCoverage }).call(query);
    expect(result.status === 'ok' && result.citations).toEqual([{ kind: 'element', ref: entityRef('a') }, { kind: 'element', ref: entityRef('b') }]);
    expect(store.stored).toEqual([]);
  });

  it('returns roles and masked or unavailable values as the reader gave them', async () => {
    const shaped = nodeOf('a', { role: 'party', values: [{ key: 'alpha', state: 'masked' }, { key: 'beta', state: 'unavailable' }] });
    const result = await searchSetup({ reader: served([shaped]) }).call(query);
    expect(outputOf(result)).toEqual({ nodes: [shaped] });
  });

  it.each([
    ['a stored relationship', edgeOf(storedRef('r'))],
    ['an aggregate relationship', aggregateEdge()],
  ])('fails with unexpected-element when the read returns %s, returning no node', async (_name, edge) => {
    expect(await searchSetup({ reader: scriptedReader([page([nodeOf('a'), edge])]) }).call(query)).toEqual({ status: 'failed', code: 'unexpected-element' });
  });

  it('checks for a relationship before the cap', async () => {
    const elements = [...nodes(MAX_NODES), edgeOf(storedRef('r'))];
    expect(await searchSetup({ reader: scriptedReader([page(elements)]) }).call(query)).toEqual({ status: 'failed', code: 'unexpected-element' });
  });

  it('fails with over-cap, returning no node and no citation, when a reader returns more than the cap in one read', async () => {
    const result = await searchSetup({ reader: scriptedReader([page(nodes(MAX_NODES + 1))]) }).call(query);
    expect(result).toEqual({ status: 'failed', code: 'over-cap' });
  });

  it('returns exactly the cap in full', async () => {
    const result = await searchSetup({ reader: scriptedReader([page(nodes(MAX_NODES))]) }).call(query);
    expect(result.status).toBe('ok');
    expect(nodesOf(result)).toHaveLength(MAX_NODES);
  });

  it('returns the cap with a continuation, then the rest, losing no node and repeating none', async () => {
    const reader = served(nodes(5, 'a'), nodes(5, 'b'), nodes(5, 'c'), nodes(5, 'd'), nodes(5, 'e'), nodes(5, 'f'));
    const { call } = searchSetup({ reader, pageSize: 5, maxPages: 5 });
    const first = await call(query);
    const second = await call({ ...query, continuation: continuationOf(first) });
    expect(first.status).toBe('partial');
    expect(nodesOf(first)).toHaveLength(MAX_NODES);
    expect(second.status).toBe('ok');
    expect(nodesOf(second)).toHaveLength(5);
    expect([...idsOf(first), ...idsOf(second)]).toEqual(['a', 'b', 'c', 'd', 'e', 'f'].flatMap((letter) => [0, 1, 2, 3, 4].map((index) => `${letter}${index}`)));
  });
});

describe('hidden matches and stopped reads', () => {
  interface Element {
    readonly node: ReturnType<typeof nodeOf>;
    readonly text: string;
    readonly visible: boolean;
  }
  /** A reader that keeps the obligation: it matches only elements whose value is shown, so a masked or hidden element never answers. */
  const keeping = (elements: readonly Element[]) => memoryFor((parameters) => ({ pages: [pageOf(elements.filter((element) => element.visible && element.text === parameters['value']).map((element) => element.node))] }));
  const outcome = async (reader: Reader, value: string) => {
    const store = coverageStore();
    const result = await searchSetup({ reader, recordCoverage: store.recordCoverage }).call({ property: 'alpha', value });
    return { result, stored: store.stored };
  };

  it('gives the same results and evidence for a hidden match and for no match, once both omitted and once both refused with one code', async () => {
    const shown: Element = { node: nodeOf('shown'), text: 'other', visible: true };
    const hidden: Element = { node: nodeOf('hidden'), text: 'target', visible: false };
    expect(await outcome(keeping([shown, hidden]), 'target')).toEqual(await outcome(keeping([shown]), 'target'));
    const refusing = () => scriptedReader([{ status: 'refused', code: 'not-allowed' }]);
    const refusedHidden = await outcome(refusing(), 'target');
    expect(refusedHidden).toEqual(await outcome(refusing(), 'missing'));
    expect(refusedHidden).toEqual({ result: { status: 'refused', code: 'not-allowed' }, stored: [] });
  });

  it('gives identical results and evidence when a masked element holds the searched value and when it holds another, and holds no masked reference', async () => {
    const masked = (text: string): Element => ({ node: nodeOf('masked-one', { values: [{ key: 'alpha', state: 'masked' }] }), text, visible: false });
    const shown: Element = { node: nodeOf('shown'), text: 'v', visible: true };
    const holding = await outcome(keeping([shown, masked('v')]), 'v');
    expect(holding).toEqual(await outcome(keeping([shown, masked('other')]), 'v'));
    expect(JSON.stringify(holding.result)).not.toContain('masked-one');
    expect(idsOf(holding.result)).toEqual(['shown']);
  });

  it('adds no per-element status, count of hidden matches or echo of the value searched', async () => {
    const result = await searchSetup({ reader: served([nodeOf('a')]) }).call({ property: 'alpha', value: 'unique-needle-42' });
    expect(JSON.stringify(result)).not.toContain('unique-needle-42');
    expect(Object.keys(outputOf(result) ?? {}).sort()).toEqual(['nodes']);
  });

  it('refuses with the reader code and records nothing when the read is refused', async () => {
    const store = coverageStore();
    const result = await searchSetup({ reader: scriptedReader([{ status: 'refused', code: 'not-allowed' }]), recordCoverage: store.recordCoverage }).call(query);
    expect(result).toEqual({ status: 'refused', code: 'not-allowed' });
    expect(store.stored).toEqual([]);
  });

  it.each([
    ['source-down', { status: 'failed', code: 'source-down' }, { status: 'failed', code: 'source-down' }],
    ['a result that breaks the contract', { status: 'ok', elements: 'none' }, { status: 'failed', code: 'invalid-read-result' }],
  ])('answers a first page of %s as failed', async (_name, served, expected) => {
    expect(await searchSetup({ reader: scriptedReader([served]) }).call(query)).toEqual(expected);
  });

  it('lets a rejected reader promise reject', async () => {
    const { set } = searchSetup({ reader: scriptedReader([new Error('the reader broke')]) });
    await expect(set.dispatch({ callId: 'c', name: SEARCH_ENTITIES, args: query }, controlOf())).rejects.toThrow('the reader broke');
  });

  it.each([
    ['refused', { status: 'refused', code: 'not-allowed' }, 'not-allowed'],
    ['failed', { status: 'failed', code: 'source-down' }, 'source-down'],
    ['broken', { status: 'ok', elements: 'none' }, 'invalid-read-result'],
  ])('keeps the earlier page and stops with the code when a later page is %s, adding nothing of the stopped page', async (_name, later, code) => {
    const result = await searchSetup({ reader: scriptedReader([page([nodeOf('a')], { continuation: 'next' }), later]) }).call(query);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code }] });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], continuation: 'next' });
    expect(result.status === 'partial' && result.citations).toEqual([{ kind: 'element', ref: entityRef('a') }]);
  });

  it.each([
    ['with a continuation', { continuation: 'more' }, 'budget'],
    ['without a continuation', {}, 'timeout'],
  ])('keeps every notRead entry and its label when a read is partial %s, adding no more-available', async (_name, extra, firstCode) => {
    const notRead = [{ code: firstCode }, { code: 'masked', count: exact(2, 'not-retrieved') }];
    const result = await searchSetup({ reader: scriptedReader([{ status: 'partial', elements: [nodeOf('a')], coverage: coverageOf(), notRead, ...extra }]) }).call(query);
    expect(result).toMatchObject({ status: 'partial', omitted: notRead });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], ...extra });
  });

  it('refuses with budget and does not call the reader when the reads are already spent', async () => {
    const reader = served([nodeOf('a')]);
    expect(await searchSetup({ reader, budget: createTurnBudget({ [READS]: 0 }) }).call(query)).toEqual({ status: 'refused', code: 'budget' });
    expect(reader.log).toEqual([]);
  });

  it.each([
    ['a single-page read', [[nodeOf('a')]], 1],
    ['a two-page read', [[nodeOf('a')], [nodeOf('b')]], 2],
  ])('spends one successful reads unit before each reader call for %s', async (_name, pages, expected) => {
    const events: string[] = [];
    const real = createTurnBudget({});
    const recording: Budget = { ...real, spend: (dimension, amount) => { const result = real.spend(dimension, amount); if (dimension === READS && result.ok) events.push('spend'); return result; } };
    const inner = served(...pages);
    const reader: Reader = { read: (request, signal) => { events.push('read'); return inner.read(request, signal); } };
    await searchSetup({ reader, budget: recording }).call(query);
    expect(events).toEqual(Array.from({ length: expected }, () => ['spend', 'read']).flat());
  });

  it('stops before the second page when the budget pays for the first only, keeping the first page and the continuation', async () => {
    const reader = served([nodeOf('a')], [nodeOf('b')]);
    const result = await searchSetup({ reader, budget: createTurnBudget({ [READS]: 1 }) }).call(query);
    expect(reader.log).toHaveLength(1);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'budget' }], coverage: coverageOf() });
    expect(outputOf(result)).toMatchObject({ nodes: [nodeOf('a')], continuation: expect.any(String) });
  });
});
