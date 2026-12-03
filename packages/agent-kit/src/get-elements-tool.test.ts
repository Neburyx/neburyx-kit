import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { checkToolResult, parseSentenceCitations, parseToolResult, type Reader, type ToolResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { GET_ELEMENTS, GET_ELEMENTS_DESCRIPTOR, GET_ELEMENTS_OPERATION, MAX_REFERENCES, READS, createGetElementsSpec, createReadDispatch, createToolSet, createTurnBudget, runAgent, type Budget } from './index.ts';
import { answerOffer, baseOptions, controlOf } from '../test-support/loop-fixtures.ts';
import { aggregateEdge, aggregateRef, coverageOf, derivedRef, edgeOf, entityRef, evidenceSet, nodeOf, pageOf, readerFor, storedRef, viaRef } from '../test-support/element-fixtures.ts';
import { estimated, exact, lowerBound, scriptedReader, unknown } from '../test-support/read-fixtures.ts';

interface Setup {
  readonly reader: Reader;
  readonly budget?: Budget;
  readonly maxPages?: number;
  readonly evidence?: ReturnType<typeof evidenceSet>;
}

function setup({ reader, budget = createTurnBudget({}), maxPages, evidence = evidenceSet() }: Setup) {
  const dispatch = createReadDispatch({ operations: [GET_ELEMENTS_OPERATION], reader, budget, signal: new AbortController().signal, bindings: { [GET_ELEMENTS]: { operation: GET_ELEMENTS } }, maxPages });
  const tool = dispatch.tool(createGetElementsSpec({ record: evidence.record }));
  if (tool === undefined) throw new Error('the tool was not built');
  const set = createToolSet();
  set.addStarter(tool);
  const call = async (args: Readonly<Record<string, unknown>>): Promise<ToolResult> => {
    const parsed = parseToolResult(JSON.parse(await set.dispatch({ callId: 'c', name: GET_ELEMENTS, args }, controlOf())));
    if (!parsed.ok) throw new Error('not a tool result');
    return parsed.value;
  };
  return { set, call, evidence, budget };
}

const one = { entities: [entityRef('a')] };
const served = (...elements: Parameters<typeof pageOf>[0][]) => readerFor(() => ({ pages: elements.map((page) => pageOf(page)) }));
const outputOf = (result: ToolResult) => (result.status === 'ok' || result.status === 'partial' ? result.output : undefined);

describe('a first lookup through the loop', () => {
  it('sends the bound operation with exactly the references and gives the model the node, cited', async () => {
    const reader = served([nodeOf('a')]);
    const { set, evidence } = setup({ reader });
    const heard: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: GET_ELEMENTS, args: one }])
      .respond((messages) => {
        heard.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect(reader.log).toEqual([{ operation: GET_ELEMENTS, version: '1.0.0', parameters: { entities: [entityRef('a')], relationships: [] } }]);
    expect(heard[0]).toContain('\\"stableId\\":\\"a\\"');
    expect(evidence.records).toHaveLength(2);
  });

  it('gives an ok result valid against the descriptor, with citations that resolve to the stored records', async () => {
    const { call, evidence } = setup({ reader: served([nodeOf('a')]) });
    const result = await call(one);
    expect(result.status).toBe('ok');
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
    expect(checkToolResult(GET_ELEMENTS_DESCRIPTOR, result)).toEqual([]);
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(parseSentenceCitations({ citations: result.citations, reads: evidence.records }).ok).toBe(true);
  });

  it('carries query-like text as a value and sends no field beyond the operation, its version and the parameters', async () => {
    const reader = served([nodeOf('MATCH (n) RETURN n')]);
    const { call } = setup({ reader });
    await call({ entities: [entityRef('MATCH (n) RETURN n')] });
    const [request] = reader.log;
    expect(Object.keys(request ?? {}).sort()).toEqual(['operation', 'parameters', 'version']);
    expect(request?.parameters).toEqual({ entities: [entityRef('MATCH (n) RETURN n')], relationships: [] });
  });

  it.each([
    ['no reference', {}],
    ['both arrays empty', { entities: [], relationships: [] }],
    ['one over the most', { entities: Array.from({ length: MAX_REFERENCES + 1 }, (_unused, index) => entityRef(`e${index}`)) }],
    ['a mixed call one over', { entities: Array.from({ length: Math.ceil((MAX_REFERENCES + 1) / 2) }, (_unused, index) => entityRef(`e${index}`)), relationships: Array.from({ length: Math.floor((MAX_REFERENCES + 1) / 2) }, (_unused, index) => storedRef(`r${index}`)) }],
    ['repeats over the most', { entities: Array.from({ length: MAX_REFERENCES + 1 }, () => entityRef('same')) }],
    ['an extra field', { entities: [entityRef('a')], query: 'free text' }],
    ['an operation field', { entities: [entityRef('a')], operation: 'other' }],
    ['a reference with a missing part', { entities: [{ sourceId: 'fixture', entityType: 'thing' }] }],
    ['a reference with an empty part', { entities: [{ ...entityRef('a'), stableId: '' }] }],
    ['a derived reference with a supporting list', { relationships: [{ ...derivedRef(), supporting: [storedRef('r')] }] }],
    ['a string where a reference is expected', { entities: ['a'] }],
  ])('refuses %s as invalid arguments and never calls the reader', async (_name, args) => {
    const reader = served([nodeOf('a')]);
    const { set } = setup({ reader });
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: GET_ELEMENTS, args }, controlOf()))).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it('accepts the most references in one call', async () => {
    const { call } = setup({ reader: served([nodeOf('a')]) });
    const result = await call({ entities: Array.from({ length: MAX_REFERENCES }, (_unused, index) => entityRef(`e${index}`)) });
    expect(result.status).toBe('ok');
  });
});

describe('retrieval by reference', () => {
  it('returns edges for every form of relationship reference as the reader gave them, nodes empty', async () => {
    const edges = [edgeOf(storedRef('r')), aggregateEdge(), edgeOf(derivedRef()), edgeOf(viaRef())];
    const reader = served(edges);
    const { call } = setup({ reader });
    const result = await call({ relationships: [storedRef('r'), aggregateRef(), derivedRef(), viaRef()] });
    expect(outputOf(result)).toEqual({ nodes: [], edges });
    expect(reader.log[0]?.parameters).toEqual({ entities: [], relationships: [storedRef('r'), aggregateRef(), derivedRef(), viaRef()] });
  });

  it('keeps an aggregate as the aggregate with its member count label', async () => {
    const { call } = setup({ reader: served([aggregateEdge()]) });
    expect(outputOf(await call({ relationships: [aggregateRef()] }))).toEqual({ nodes: [], edges: [aggregateEdge()] });
  });

  it('returns a derived edge with the supporting evidence the host gave it, and cites it by that reference', async () => {
    const supported = edgeOf({ ...derivedRef(), supporting: [storedRef('s1')] });
    const { call } = setup({ reader: served([supported]) });
    const result = await call({ relationships: [derivedRef()] });
    expect(outputOf(result)).toEqual({ nodes: [], edges: [supported] });
    expect(result.status === 'ok' && result.citations).toContainEqual({ kind: 'element', ref: supported.ref });
  });

  it('returns nodes and edges together, citing each by its reference with one read and one coverage citation', async () => {
    const edge = edgeOf(storedRef('r'));
    const { call, evidence } = setup({ reader: served([nodeOf('a'), edge]) });
    const result = await call({ entities: [entityRef('a')], relationships: [storedRef('r')] });
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.citations).toEqual([{ kind: 'read', key: 's1' }, { kind: 'coverage', key: 'c1' }, { kind: 'element', ref: entityRef('a') }, { kind: 'element', ref: edge.ref }]);
    expect(evidence.records[0]).toMatchObject({ kind: 'read', key: 's1', listed: [entityRef('a'), edge.ref] });
    expect(parseSentenceCitations({ citations: result.citations, reads: evidence.records }).ok).toBe(true);
  });

  it('still records and cites an empty successful read', async () => {
    const { call, evidence } = setup({ reader: readerFor(() => ({ pages: [pageOf([], coverageOf({ retrieved: exact(0) }))] })) });
    const result = await call(one);
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(outputOf(result)).toEqual({ nodes: [], edges: [] });
    expect(result.citations).toEqual([{ kind: 'read', key: 's1' }, { kind: 'coverage', key: 'c1' }]);
    expect(parseSentenceCitations({ citations: result.citations, reads: evidence.records }).ok).toBe(true);
  });

  it('covers both pages of a merged read in the output, the records and the citations', async () => {
    const reader = served([nodeOf('a')], [nodeOf('b')]);
    const { call, evidence } = setup({ reader });
    const result = await call({ entities: [entityRef('a'), entityRef('b')] });
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a'), nodeOf('b')], edges: [] });
    expect(evidence.records[0]).toMatchObject({ kind: 'read', listed: [entityRef('a'), entityRef('b')] });
    expect(reader.log).toHaveLength(2);
    expect(parseSentenceCitations({ citations: result.citations, reads: evidence.records }).ok).toBe(true);
  });

  it('resolves the records of two specs that share one evidence set without a duplicate key', async () => {
    const evidence = evidenceSet();
    const first = setup({ reader: served([nodeOf('a')]), evidence });
    const second = setup({ reader: served([nodeOf('b')]), evidence });
    const a = await first.call(one);
    const b = await second.call({ entities: [entityRef('b')] });
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected ok');
    const keys = evidence.records.map((record) => record.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(parseSentenceCitations({ citations: [...a.citations, ...b.citations], reads: evidence.records }).ok).toBe(true);
  });

  it.each([
    ['exact', coverageOf({ retrieved: exact(1), notRetrieved: exact(2, 'not-retrieved') })],
    ['lowerBound', coverageOf({ retrieved: lowerBound(1), notRetrieved: lowerBound(2, 'not-retrieved') })],
    ['estimated', coverageOf({ retrieved: estimated(1), notRetrieved: estimated(2, 'not-retrieved') })],
    ['unknown', coverageOf({ retrieved: unknown(), notRetrieved: unknown('not-retrieved') })],
  ])('gives a read with %s labels its coverage unchanged', async (_name, coverage) => {
    const { call, evidence } = setup({ reader: readerFor(() => ({ pages: [pageOf([nodeOf('a')], coverage)] })) });
    const result = await call(one);
    expect(result.status === 'ok' && result.coverage).toEqual(coverage);
    expect(evidence.records[1]).toMatchObject({ kind: 'coverage', coverage });
  });

  it('returns roles and masked or unavailable values as the reader gave them', async () => {
    const node = nodeOf('a', { role: 'mapped-role', values: [{ key: 'one', state: 'masked' }, { key: 'two', state: 'unavailable' }] });
    const edge = { ...edgeOf(storedRef('r')), role: 'edge-role', values: [{ key: 'one', state: 'masked' as const }] };
    const { call } = setup({ reader: served([node, edge]) });
    expect(outputOf(await call({ entities: [entityRef('a')], relationships: [storedRef('r')] }))).toEqual({ nodes: [node], edges: [edge] });
  });

  it('lists only what came back when the source has no element for a reference, and the read is ok', async () => {
    const { call } = setup({ reader: served([nodeOf('a')]) });
    const result = await call({ entities: [entityRef('a'), entityRef('missing')] });
    expect(result.status).toBe('ok');
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
  });
});

describe('stopped reads', () => {
  const gate = readerFor((parameters) => {
    const sent = JSON.stringify(parameters);
    if (sent.includes('forbidden') || sent.includes('other-source')) return { status: 'refused', code: 'not-allowed' };
    return { pages: [pageOf([nodeOf('a')])] };
  });

  it.each([
    ['one unauthorized reference among valid ones', { entities: [entityRef('a'), entityRef('forbidden')] }],
    ['a via reference whose leg is from another source', { relationships: [{ ...viaRef(), firstLeg: { ...storedRef('leg-1'), sourceId: 'other-source' } }] }],
  ])('refuses the whole call for %s, with no element, citation or record', async (_name, args) => {
    const { call, evidence } = setup({ reader: gate });
    expect(await call(args)).toEqual({ status: 'refused', code: 'not-allowed' });
    expect(evidence.records).toEqual([]);
  });

  it('gives a failed first read as exactly its status and code', async () => {
    const { call, evidence } = setup({ reader: readerFor(() => ({ status: 'failed', code: 'source-down' })) });
    expect(await call(one)).toEqual({ status: 'failed', code: 'source-down' });
    expect(evidence.records).toEqual([]);
  });

  it('gives a first result that breaks the contract as a failed read', async () => {
    const { call } = setup({ reader: scriptedReader([{ status: 'ok', elements: 'none' }]) });
    expect(await call(one)).toEqual({ status: 'failed', code: 'invalid-read-result' });
  });

  it('leaves a rejected reader promise as the host\'s error, with no tool result', async () => {
    const { set } = setup({ reader: scriptedReader([new Error('the reader broke')]) });
    await expect(set.dispatch({ callId: 'c', name: GET_ELEMENTS, args: one }, controlOf())).rejects.toThrow('the reader broke');
  });

  it.each([
    ['refused', { status: 'refused', code: 'not-allowed' }, 'not-allowed'],
    ['failed', { status: 'failed', code: 'source-down' }, 'source-down'],
    ['broken', { status: 'ok', elements: 'none' }, 'invalid-read-result'],
  ])('keeps the earlier page and stops with the code when a later page is %s, adding nothing of the stopped page', async (_name, later, code) => {
    const first = { status: 'ok', ...pageOf([nodeOf('a')]), continuation: 'next' };
    const { call, evidence } = setup({ reader: scriptedReader([first, later]) });
    const result = await call({ entities: [entityRef('a'), entityRef('b')] });
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code }] });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
    expect(result.status === 'partial' && result.citations).toEqual([{ kind: 'read', key: 's1' }, { kind: 'coverage', key: 'c1' }, { kind: 'element', ref: entityRef('a') }]);
    expect(evidence.records[0]).toMatchObject({ kind: 'read', listed: [entityRef('a')] });
  });

  it.each([
    ['with a continuation', { continuation: 'more' }, 'budget'],
    ['without a continuation', {}, 'timeout'],
  ])('keeps every notRead entry and its count label when a read is partial %s', async (_name, extra, firstCode) => {
    const notRead = [{ code: firstCode }, { code: 'masked', count: exact(2, 'not-retrieved') }];
    const { call } = setup({ reader: scriptedReader([{ status: 'partial', ...pageOf([nodeOf('a')]), notRead, ...extra }]) });
    const result = await call(one);
    expect(result).toMatchObject({ status: 'partial', omitted: notRead });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
  });

  it('says more is available when the page limit ends a read with a continuation left', async () => {
    const pages = [1, 2, 3].map((index) => ({ status: 'ok', ...pageOf([nodeOf(`n${index}`)]), continuation: `c${index}` }));
    const { call } = setup({ reader: scriptedReader(pages), maxPages: 2 });
    const result = await call(one);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'more-available' }] });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('n1'), nodeOf('n2')], edges: [] });
  });

  it('says more is available when a page with uncounted elements ends a read with a continuation left', async () => {
    const page = { status: 'ok', ...pageOf([nodeOf('a')], coverageOf({ uncounted: 1 })), continuation: 'c1' };
    const { call } = setup({ reader: scriptedReader([page, page]) });
    const result = await call(one);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'more-available' }] });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
  });

  it('refuses with budget and does not call the reader when the reads are already spent', async () => {
    const reader = served([nodeOf('a')]);
    const { call } = setup({ reader, budget: createTurnBudget({ [READS]: 0 }) });
    expect(await call(one)).toEqual({ status: 'refused', code: 'budget' });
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
    await setup({ reader, budget: recording }).call({ entities: [entityRef('a'), entityRef('b')] });
    expect(events).toEqual(Array.from({ length: expected }, () => ['spend', 'read']).flat());
  });

  it('stops before the second page when the budget pays for the first only, keeping the first page and saying budget', async () => {
    const reader = served([nodeOf('a')], [nodeOf('b')]);
    const { call } = setup({ reader, budget: createTurnBudget({ [READS]: 1 }) });
    const result = await call({ entities: [entityRef('a'), entityRef('b')] });
    expect(reader.log).toHaveLength(1);
    expect(result).toMatchObject({ status: 'partial', omitted: [{ code: 'budget' }], coverage: coverageOf() });
    expect(outputOf(result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
  });
});

describe('probing for references', () => {
  const probe = async (reader: Reader, id: string) => {
    const { call, evidence } = setup({ reader });
    return { result: await call({ entities: [entityRef('a'), entityRef(id)] }), records: evidence.records };
  };

  it('gives the same result for a reference that is hidden and one that does not exist when the reader omits both', async () => {
    const reader = readerFor((parameters) => ({ pages: [pageOf(JSON.stringify(parameters).includes('"a"') ? [nodeOf('a')] : [])] }));
    const hidden = await probe(reader, 'hidden');
    const missing = await probe(reader, 'missing');
    expect(hidden).toEqual(missing);
    expect(outputOf(hidden.result)).toEqual({ nodes: [nodeOf('a')], edges: [] });
  });

  it('gives the same refusal for a reference that is hidden and one that does not exist when the reader refuses both', async () => {
    const reader = readerFor((parameters) => {
      const sent = JSON.stringify(parameters);
      return sent.includes('hidden') || sent.includes('missing') ? { status: 'refused', code: 'not-available' } : { pages: [pageOf([nodeOf('a')])] };
    });
    const hidden = await probe(reader, 'hidden');
    const missing = await probe(reader, 'missing');
    expect(hidden).toEqual(missing);
    expect(hidden.result).toEqual({ status: 'refused', code: 'not-available' });
    expect(hidden.records).toEqual([]);
  });

  it('adds no per-reference status or echo of the references it was asked for', async () => {
    const { result } = await probe(served([nodeOf('a')]), 'missing');
    expect(JSON.stringify(result)).not.toContain('missing');
  });
});
