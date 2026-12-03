import { checkSentenceCitations, compileEmbeddedSchema, parseToolDescriptor, type ReadResult } from '@neburyx-kit/contracts';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { EXPAND_COVERAGE_KEY, EXPAND_TOOL_DESCRIPTOR } from './expand-tool.ts';
import { EXPAND_OPERATION, EXPAND_TOOL_NAME, catalogueFailures, createExpandToolSpec, createReadDispatch, createToolSet, createTurnBudget, type ToolImplementation } from './index.ts';
import { GRAPH_HUB, WRONG_SOURCE_CODE, createExpandGraphReader, graphDecoy, graphNeighbour } from './testing/expand-graph.ts';
import { EXPAND_CONTRACT_CASES, createMemoryReader, expandBehaviourFailures, toolContractFailures } from './testing/index.ts';
import { expandHost, expandToolFor, hub, listOf, okOf, partialOf, refsOf, resultOf } from '../test-support/expand-fixtures.ts';
import { controlOf } from '../test-support/loop-fixtures.ts';
import { OTHER_OPERATION, coverageOf, estimated, exact, lowerBound, scriptedReader } from '../test-support/read-fixtures.ts';
import { fixtureTool } from '../test-support/tool-fixtures.ts';

const nodeRefs = (indexes: readonly number[]) => indexes.map((index) => JSON.stringify(graphNeighbour(index).node.ref));
const edgeRefs = (indexes: readonly number[]) => indexes.map((index) => JSON.stringify(graphNeighbour(index).edge.ref));
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index);
const okPage = (elements: readonly unknown[], extra: Record<string, unknown> = {}) => ({ status: 'ok', elements, coverage: coverageOf(), ...extra });
const pairOf = (index: number) => [graphNeighbour(index).node, graphNeighbour(index).edge];
const emptyCoverage = { scope: 'page', retrieved: exact(0), notRetrieved: exact(0, 'not-retrieved'), uncounted: 0 } as const;

describe('story 1: the expand tool, its operation and the first page', () => {
  it('is not offered with no binding, a binding to an unregistered name, or to an unregistered version', () => {
    const reader = createExpandGraphReader({ neighbours: 1, pageSize: 5 });
    const spec = createExpandToolSpec({ recordCoverage: () => 'c1' });
    const build = (bindings: Record<string, { operation: string; version?: string }>) => createReadDispatch({ operations: [EXPAND_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings, maxPages: 1 }).tool(spec);
    expect(build({})).toBeUndefined();
    expect(build({ [EXPAND_TOOL_NAME]: { operation: 'unregistered' } })).toBeUndefined();
    expect(build({ [EXPAND_TOOL_NAME]: { operation: EXPAND_OPERATION.name, version: '9.9.9' } })).toBeUndefined();
    expect(build({ [EXPAND_TOOL_NAME]: { operation: EXPAND_OPERATION.name } })).toBeDefined();
  });

  it.each([
    ['a field at the root', { entity: hub, extra: 1 }],
    ['a field inside the entity', { entity: { ...hub, extra: 1 } }],
    ['a query field', { entity: hub, query: 'free text' }],
    ['another registered operation named as operation', { entity: hub, operation: 'other_items' }],
    ['an entity missing a field', { entity: { sourceId: 'fixture', entityType: 'thing' } }],
    ['an empty string in the entity', { entity: { ...hub, stableId: '' } }],
    ['an empty continuation', { entity: hub, continuation: '' }],
    ['a direction that is not offered', { entity: hub, direction: 'sideways' }],
    ['a filter that is not an array', { entity: hub, neighbourTypes: 'alpha' }],
    ['a list item that is not a string', { entity: hub, relationshipTypes: ['rel-a', 3] }],
  ])('fails %s with invalid-arguments and never reads, though both operations are registered', async (_name, args) => {
    const reader = scriptedReader([okPage(pairOf(0))]);
    const host = expandHost(reader, { extraOperations: [OTHER_OPERATION] });
    expect(await host.call(args)).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.requests).toEqual([]);
  });

  it('sends the bound operation and version with the entity only, and maps the page: references, ends, direction, times, coverage and citations', async () => {
    const reader = createExpandGraphReader({ neighbours: 2, pageSize: 5 });
    const result = okOf(await expandHost(reader).call({ entity: hub }));
    expect(reader.log).toHaveLength(1);
    expect(reader.log[0]).toMatchObject({ operation: 'expand_neighbours', version: '1.0.0' });
    expect(reader.log[0]?.parameters).toEqual({ entity: hub });
    expect(result.output).toEqual({
      neighbours: [0, 1].map((index) => ({ ref: graphNeighbour(index).node.ref })),
      edges: [0, 1].map((index) => ({ ref: graphNeighbour(index).edge.ref, from: graphNeighbour(index).edge.from, to: graphNeighbour(index).edge.to, direction: 'directed', observedAt: graphNeighbour(index).observedAt })),
    });
    expect(result.coverage).toEqual({ scope: 'page', retrieved: exact(2), notRetrieved: exact(0, 'not-retrieved'), uncounted: 0 });
    expect(result.citations).toEqual([...nodeRefs([0, 1]), ...edgeRefs([0, 1])].map((ref) => ({ kind: 'element', ref: JSON.parse(ref) })));
  });

  it('keeps the role, the validity and an undirected direction of what the reader returned, and an aggregate reference', async () => {
    const node = { ref: { sourceId: 'fixture', entityType: 'alpha', stableId: 'n9' }, role: 'party', values: [] };
    const edge = { ref: { form: 'aggregate', sourceId: 'fixture', type: 'rel-a', from: GRAPH_HUB, to: node.ref }, from: GRAPH_HUB, to: node.ref, direction: 'undirected', role: 'link', validFrom: '2026-01-01T00:00:00Z', validTo: '2026-02-01T00:00:00Z', memberCount: exact(3, 'members'), memberData: 'none' };
    const result = okOf(await expandHost(scriptedReader([okPage([node, edge])])).call({ entity: hub }));
    expect(result.output['neighbours']).toEqual([{ ref: node.ref, role: 'party' }]);
    expect(result.output['edges']).toEqual([{ ref: edge.ref, from: GRAPH_HUB, to: node.ref, direction: 'undirected', role: 'link', validFrom: edge.validFrom, validTo: edge.validTo }]);
  });

  it('has an operation closed at every depth with no query field, and a descriptor the contracts accept', () => {
    expect(JSON.stringify(EXPAND_OPERATION.parameters)).not.toMatch(/query|cypher|sql/iu);
    const open: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (typeof node !== 'object' || node === null) return;
      if ('type' in node && node.type === 'object' && !('additionalProperties' in node && node.additionalProperties === false)) open.push(path);
      for (const [name, inner] of Object.entries(node)) walk(inner, `${path}.${name}`);
    };
    walk(EXPAND_OPERATION.parameters, 'parameters');
    expect(open).toEqual([]);
    expect(parseToolDescriptor(EXPAND_TOOL_DESCRIPTOR).ok).toBe(true);
    expect(EXPAND_TOOL_DESCRIPTOR).toMatchObject({ kind: 'read', costClass: 'low' });
  });

  describe('the output schema of the descriptor', () => {
    const compiled = compileEmbeddedSchema(EXPAND_TOOL_DESCRIPTOR.outputSchema);
    const from = { sourceId: 'fixture', entityType: 'alpha', stableId: 'a' };
    const stored = { form: 'stored', sourceId: 'fixture', type: 'rel-a', from: 'alpha', to: 'beta', stableId: 'e1' };
    const edgeWith = (ref: unknown) => ({ ref, from, to: from, direction: 'directed' });
    const outputWith = (edge: unknown, facets: unknown = undefined) => ({ neighbours: [], edges: [edge], ...(facets === undefined ? {} : { facets }) });
    const check = (output: unknown): boolean => (compiled.ok ? compiled.compiled.check(output) : false);

    it.each([
      ['a stored reference', edgeWith(stored)],
      ['an aggregate reference', edgeWith({ form: 'aggregate', sourceId: 'fixture', type: 'rel-a', from, to: from })],
      ['a derived reference', edgeWith({ form: 'derived', sourceId: 'fixture', ruleId: 'r', ruleVersion: 1, from, to: from, supporting: [stored] })],
      ['a via reference', edgeWith({ form: 'via', sourceId: 'fixture', intermediary: from, firstLeg: stored, secondLeg: stored })],
    ])('accepts %s', (_name, edge) => {
      expect(check(outputWith(edge))).toBe(true);
    });

    it.each([
      ['a reference of no known form', edgeWith({ form: 'invalid' })],
      ['a stored reference missing a field', edgeWith({ form: 'stored', sourceId: 'fixture' })],
      ['an edge with a direction that is not offered', { ...edgeWith(stored), direction: 'sideways' }],
    ])('refuses %s', (_name, edge) => {
      expect(check(outputWith(edge))).toBe(false);
    });

    it('refuses an unknown count with a value and accepts the four count labels in facets', () => {
      const facet = (count: unknown) => [{ by: 'entityType', value: 'alpha', count }];
      expect(check(outputWith(edgeWith(stored), facet({ quality: 'unknown', scope: 'page', value: 5 })))).toBe(false);
      for (const count of [{ quality: 'unknown', scope: 'page' }, { quality: 'exact', value: 1, scope: 'page' }, { quality: 'lowerBound', value: 1, scope: 'page' }, { quality: 'estimated', value: 1, scope: 'page', observedAt: '2026-01-01T00:00:00Z' }]) {
        expect(check(outputWith(edgeWith(stored), facet(count)))).toBe(true);
      }
    });

    it('fails a replacement result that breaks it, through tool-set dispatch', async () => {
      const tool: ToolImplementation = { ...expandToolFor(createExpandGraphReader({ neighbours: 1, pageSize: 5 }), { maxPages: 1, pageSize: 5 }), run: async () => ({ status: 'ok', output: outputWith(edgeWith({ form: 'invalid' })), citations: [{ kind: 'coverage', key: 'c1' }] }) };
      const set = createToolSet();
      set.addStarter(tool);
      expect(JSON.parse(await set.dispatch({ callId: 'c', name: EXPAND_TOOL_NAME, args: { entity: hub } }, controlOf()))).toEqual({ status: 'failed', code: 'output-mismatch' });
    });
  });

  it('answers a single empty page with its own coverage key, a coverage citation and a record that passes the citation check', async () => {
    const host = expandHost(scriptedReader([{ status: 'ok', elements: [], coverage: emptyCoverage }]));
    const result = okOf(await host.call({ entity: hub }));
    expect(result.output).toEqual({ neighbours: [], edges: [], coverageKey: 'c1' });
    expect(result.citations).toEqual([{ kind: 'coverage', key: 'c1' }]);
    expect(result.coverage).toEqual(emptyCoverage);
    expect(host.recorded).toEqual([{ key: 'c1', coverage: emptyCoverage }]);
    expect(checkSentenceCitations({ citations: result.citations, reads: host.recorded.map((entry) => ({ kind: 'coverage', key: entry.key, coverage: entry.coverage })) })).toEqual([]);
  });

  it('gives two empty results different keys that each resolve to that result\'s exact coverage, and passes the check on the combined evidence', async () => {
    const second = { scope: 'page', retrieved: exact(0), notRetrieved: lowerBound(7, 'not-retrieved'), uncounted: 0 } as const;
    const host = expandHost(scriptedReader([{ status: 'ok', elements: [], coverage: emptyCoverage }, { status: 'ok', elements: [], coverage: second, continuation: 'more' }]), { maxPages: 1 });
    const a = okOf(await host.call({ entity: hub }));
    const b = okOf(await host.call({ entity: hub }));
    expect([a.output['coverageKey'], b.output['coverageKey']]).toEqual(['c1', 'c2']);
    expect(a.citations).toEqual([{ kind: 'coverage', key: 'c1' }]);
    expect(b.citations).toEqual([{ kind: 'coverage', key: 'c2' }]);
    expect(a.coverage).toEqual(emptyCoverage);
    expect(b.coverage?.notRetrieved).toEqual(lowerBound(7, 'not-retrieved'));
    expect(host.recorded).toEqual([{ key: 'c1', coverage: a.coverage }, { key: 'c2', coverage: b.coverage }]);
    expect(host.recorded.every((entry) => EXPAND_COVERAGE_KEY.test(entry.key))).toBe(true);
    expect(b.output['continuation']).toBe('more');
    expect(checkSentenceCitations({ citations: [...a.citations, ...b.citations], reads: host.recorded.map((entry) => ({ kind: 'coverage', key: entry.key, coverage: entry.coverage })) })).toEqual([]);
  });

  it('fails a result whose recorder gave a key of the wrong form', async () => {
    const dispatch = createReadDispatch({ operations: [EXPAND_OPERATION], reader: scriptedReader([okPage([])]), budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { expand: { operation: 'expand_neighbours' } }, maxPages: 1 });
    const tool = dispatch.tool(createExpandToolSpec({ recordCoverage: () => 'bad key' }));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: 'expand', args: { entity: hub } }, controlOf()))).toEqual({ status: 'failed', code: 'invalid-coverage-key' });
  });

  it.each([
    [{ status: 'refused', code: 'not-allowed' }],
    [{ status: 'failed', code: 'source-down' }],
  ])('gives a first-request %j as that status and code only, and a rejected reader rejects', async (result) => {
    expect(await expandHost(scriptedReader([result])).call({ entity: hub })).toEqual(result);
    await expect(expandHost(scriptedReader([new Error('down')])).call({ entity: hub })).rejects.toThrow();
  });

  it('refuses an entity of another source and returns no data of that source', async () => {
    expect(await expandHost(createExpandGraphReader({ neighbours: 3, pageSize: 5 })).call({ entity: { ...hub, sourceId: 'other' } })).toEqual({ status: 'refused', code: WRONG_SOURCE_CODE });
  });
});

describe('story 2: paging, count labels and the budget on a supernode', () => {
  const supernode = () => createExpandGraphReader({ neighbours: 90, pageSize: 25 });

  it('reads exactly two bounded pages at maxPages 2: the first 50 neighbours and edges, the full merged coverage and the token of page three', async () => {
    const reader = supernode();
    const result = okOf(await expandHost(reader, { maxPages: 2, pageSize: 25 }).call({ entity: hub }));
    expect(reader.log).toHaveLength(2);
    expect(reader.log.map((request) => request.limits)).toEqual([{ pageSize: 25 }, { pageSize: 25 }]);
    expect(listOf(result.output, 'neighbours').map((entry) => JSON.stringify(entry))).toEqual(nodeRefs(range(0, 50)).map((ref) => JSON.stringify({ ref: JSON.parse(ref) })));
    expect(refsOf(result, 'edges')).toEqual(edgeRefs(range(0, 50)));
    expect(result.output['continuation']).toBe('memory-2');
    expect(result.coverage).toEqual({ scope: 'page', retrieved: exact(50), notRetrieved: lowerBound(40, 'not-retrieved'), uncounted: 0 });
  });

  it('does not let the model change pageSize, maxPages or limits', async () => {
    const reader = supernode();
    const host = expandHost(reader, { maxPages: 1, pageSize: 25 });
    for (const field of ['pageSize', 'maxPages', 'limits']) expect(await host.call({ entity: hub, [field]: 500 })).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it('at maxPages 1 reads one call and turns an exact remainder into a lower bound of the same value, ok with the reader\'s continuation', async () => {
    const page = okPage(pairOf(0), { coverage: coverageOf({ notRetrieved: exact(40, 'not-retrieved') }), continuation: 'next' });
    const reader = scriptedReader([page, page]);
    const result = okOf(await expandHost(reader, { maxPages: 1 }).call({ entity: hub }));
    expect(reader.requests).toHaveLength(1);
    expect(result.output['continuation']).toBe('next');
    expect(result.coverage?.notRetrieved).toEqual(lowerBound(40, 'not-retrieved'));
  });

  it('merges coverage: sums retrieved to a lower bound, takes the last page\'s remainder alone, and keeps retrieved apart from the neighbour count', async () => {
    const one = okPage(pairOf(0), { coverage: coverageOf({ retrieved: exact(4), notRetrieved: exact(30, 'not-retrieved') }), continuation: 't1' });
    const two = okPage(pairOf(1), { coverage: coverageOf({ retrieved: lowerBound(5), notRetrieved: exact(11, 'not-retrieved') }) });
    const result = okOf(await expandHost(scriptedReader([one, two]), { maxPages: 2 }).call({ entity: hub }));
    expect(result.coverage?.retrieved).toEqual(lowerBound(9));
    expect(result.coverage?.notRetrieved).toEqual(lowerBound(11, 'not-retrieved'));
    expect(listOf(result.output, 'neighbours')).toHaveLength(2);
  });

  it('turns an estimated last remainder into unknown, and stops at a page with uncounted entities, keeping its continuation', async () => {
    const one = okPage(pairOf(0), { coverage: coverageOf({ notRetrieved: estimated(5, 'not-retrieved') }), continuation: 't1' });
    const two = okPage(pairOf(1), { coverage: coverageOf({ notRetrieved: estimated(9, 'not-retrieved') }) });
    expect(okOf(await expandHost(scriptedReader([one, two]), { maxPages: 2 }).call({ entity: hub })).coverage?.notRetrieved).toEqual({ quality: 'unknown', scope: 'not-retrieved' });
    const reader = scriptedReader([{ ...one, coverage: coverageOf({ uncounted: 2, notRetrieved: lowerBound(3, 'not-retrieved') }) }, two]);
    const stopped = okOf(await expandHost(reader, { maxPages: 2 }).call({ entity: hub }));
    expect(reader.requests).toHaveLength(1);
    expect(stopped.output['continuation']).toBe('t1');
    expect(stopped.coverage?.uncounted).toBe(2);
  });

  it('resumes with the continuation: the exact next slice, disjoint from the first by node and by edge, the token apart from the parameters', async () => {
    const reader = supernode();
    const host = expandHost(reader, { maxPages: 2, pageSize: 25 });
    const first = okOf(await host.call({ entity: hub }));
    const token = first.output['continuation'];
    const second = okOf(await host.call({ entity: hub, continuation: token }));
    expect(refsOf(first, 'neighbours')).toEqual(nodeRefs(range(0, 50)));
    expect(refsOf(second, 'neighbours')).toEqual(nodeRefs(range(50, 90)));
    expect(refsOf(first, 'edges')).toEqual(edgeRefs(range(0, 50)));
    expect(refsOf(second, 'edges')).toEqual(edgeRefs(range(50, 90)));
    expect(second.output['continuation']).toBeUndefined();
    expect(reader.log[2]?.continuation).toBe(token);
    expect(reader.log[2]?.parameters).toEqual({ entity: hub });
  });

  it('refuses, as a first request, a continuation the reader did not issue or issued for other parameters', async () => {
    const reader = supernode();
    const host = expandHost(reader, { maxPages: 1 });
    expect(await host.call({ entity: hub, continuation: 'made-up' })).toEqual({ status: 'refused', code: 'invalid-continuation' });
    const first = okOf(await host.call({ entity: hub }));
    expect(await host.call({ entity: hub, direction: 'any', continuation: first.output['continuation'] })).toEqual({ status: 'refused', code: 'invalid-continuation' });
  });

  it('keeps the first page, its edges, its full coverage and the reader\'s token when the budget allows one read', async () => {
    const reader = supernode();
    const result = partialOf(await expandHost(reader, { maxPages: 2, pageSize: 25, reads: 1 }).call({ entity: hub }));
    expect(reader.log).toHaveLength(1);
    expect(result.omitted).toEqual([{ code: 'budget' }]);
    expect(result.output['continuation']).toBe('memory-1');
    expect(refsOf(result, 'neighbours')).toEqual(nodeRefs(range(0, 25)));
    expect(refsOf(result, 'edges')).toEqual(edgeRefs(range(0, 25)));
    expect(result.coverage).toEqual({ scope: 'page', retrieved: exact(25), notRetrieved: lowerBound(65, 'not-retrieved'), uncounted: 0 });
  });

  it('charges one read per reader call: two calls spend a budget of two, and the next call is refused without a read', async () => {
    const reader = supernode();
    const host = expandHost(reader, { maxPages: 2, reads: 2 });
    okOf(await host.call({ entity: hub }));
    expect(reader.log).toHaveLength(2);
    expect(await host.call({ entity: hub })).toEqual({ status: 'refused', code: 'budget' });
    expect(reader.log).toHaveLength(2);
  });

  it('refuses with the budget code and does not read when no read is left', async () => {
    const reader = supernode();
    expect(await expandHost(reader, { reads: 0 }).call({ entity: hub })).toEqual({ status: 'refused', code: 'budget' });
    expect(reader.log).toEqual([]);
  });

  it('keeps a reader-authored partial: its codes, count labels and continuation', async () => {
    const partial = { status: 'partial', elements: pairOf(0), coverage: coverageOf(), continuation: 'resume', notRead: [{ code: 'masked', count: lowerBound(3, 'not-retrieved') }] };
    const result = partialOf(await expandHost(scriptedReader([partial]), { maxPages: 1 }).call({ entity: hub }));
    expect(result.omitted).toEqual([{ code: 'masked', count: lowerBound(3, 'not-retrieved') }]);
    expect(result.output['continuation']).toBe('resume');
  });

  it('answers a merged empty result with its own key, the merged coverage and the continuation, all in agreement', async () => {
    const one = { status: 'ok', elements: [], coverage: coverageOf({ retrieved: exact(0), notRetrieved: lowerBound(2, 'not-retrieved') }), continuation: 't1' };
    const two = { status: 'ok', elements: [], coverage: coverageOf({ retrieved: exact(0), notRetrieved: lowerBound(1, 'not-retrieved') }), continuation: 't2' };
    const host = expandHost(scriptedReader([one, two]), { maxPages: 2 });
    const result = okOf(await host.call({ entity: hub }));
    expect(result.output).toEqual({ neighbours: [], edges: [], continuation: 't2', coverageKey: 'c1' });
    expect(result.coverage?.notRetrieved).toEqual(lowerBound(1, 'not-retrieved'));
    expect(result.citations).toEqual([{ kind: 'coverage', key: 'c1' }]);
    expect(host.recorded).toEqual([{ key: 'c1', coverage: result.coverage }]);
    expect(checkSentenceCitations({ citations: result.citations, reads: host.recorded.map((entry) => ({ kind: 'coverage', key: entry.key, coverage: entry.coverage })) })).toEqual([]);
  });
});

describe('story 3: filters, one hop and the reader\'s facets', () => {
  const graph = () => createExpandGraphReader({ neighbours: 12, pageSize: 30 });
  const evens = range(0, 12).filter((index) => index % 2 === 0);
  const odds = range(0, 12).filter((index) => index % 2 === 1);

  it.each([
    ['no filter', {}, range(0, 12)],
    ['a neighbour type', { neighbourTypes: ['alpha'] }, evens],
    ['a relationship type', { relationshipTypes: ['rel-b'] }, odds],
    ['direction out', { direction: 'out' }, evens],
    ['direction in', { direction: 'in' }, odds],
    ['a window from day 3', { from: '2026-01-03T00:00:00Z' }, range(2, 12)],
    ['a window to day 3', { to: '2026-01-03T00:00:00Z' }, range(0, 3)],
    ['a window from day 2 to day 4', { from: '2026-01-02T00:00:00Z', to: '2026-01-04T00:00:00Z' }, range(1, 4)],
    ['type and window together', { neighbourTypes: ['beta'], from: '2026-01-02T00:00:00Z', to: '2026-01-06T00:00:00Z' }, [1, 3, 5]],
  ])('returns exactly the matching nodes and edges for %s, and sends only the model\'s fields', async (_name, filter, expected) => {
    const reader = graph();
    const result = await expandHost(reader, { maxPages: 1 }).call({ entity: hub, ...filter });
    expect(refsOf(result, 'neighbours')).toEqual(nodeRefs(expected));
    expect(refsOf(result, 'edges')).toEqual(edgeRefs(expected));
    expect(reader.log[0]?.parameters).toEqual({ entity: hub, ...filter });
  });

  it('is one hop: the hub gives its twelve neighbours and no node behind them, and a neighbour gives the hub and the node behind it', async () => {
    const host = expandHost(graph(), { maxPages: 1 });
    expect(refsOf(await host.call({ entity: hub }), 'neighbours')).toEqual(nodeRefs(range(0, 12)));
    const behind = await host.call({ entity: { ...hub, entityType: 'alpha', stableId: 'n3' } });
    expect(refsOf(behind, 'neighbours')).toEqual([JSON.stringify(GRAPH_HUB), JSON.stringify(graphDecoy(3).node.ref)]);
    expect(refsOf(behind, 'edges')).toEqual([JSON.stringify(graphNeighbour(3).edge.ref), JSON.stringify(graphDecoy(3).edge.ref)]);
  });

  it('sends the same filters on resume, with the token apart', async () => {
    const reader = createExpandGraphReader({ neighbours: 12, pageSize: 2 });
    const host = expandHost(reader, { maxPages: 1 });
    const first = okOf(await host.call({ entity: hub, direction: 'out' }));
    await host.call({ entity: hub, direction: 'out', continuation: first.output['continuation'] });
    expect(reader.log[1]?.parameters).toEqual({ entity: hub, direction: 'out' });
    expect(reader.log[1]?.continuation).toBe(first.output['continuation']);
  });

  it.each([
    ['a number', { from: 5 }],
    ['a malformed string', { from: '2026-01-01' }],
    ['an impossible date', { to: '2026-02-30T00:00:00Z' }],
    ['a reversed window', { from: '2026-01-05T00:00:00Z', to: '2026-01-04T00:00:00Z' }],
    ['a reversed window by fractions', { from: '2026-01-05T00:00:00.5Z', to: '2026-01-05T00:00:00.25Z' }],
    ['a duplicate neighbour type', { neighbourTypes: ['alpha', 'alpha'] }],
    ['a duplicate relationship type', { relationshipTypes: ['rel-a', 'rel-a'] }],
  ])('fails %s with invalid-arguments and an empty log', async (_name, filter) => {
    const reader = graph();
    expect(await expandHost(reader).call({ entity: hub, ...filter })).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it('accepts a window whose bounds are equal, a fractional window in order, and a list without a duplicate', async () => {
    const reader = graph();
    const host = expandHost(reader, { maxPages: 1 });
    expect(resultOf(await host.call({ entity: hub, from: '2026-01-02T00:00:00Z', to: '2026-01-02T00:00:00Z' })).status).toBe('ok');
    expect(resultOf(await host.call({ entity: hub, from: '2026-01-02T00:00:00.25Z', to: '2026-01-02T00:00:00.5Z' })).status).toBe('ok');
    expect(resultOf(await host.call({ entity: hub, neighbourTypes: ['alpha', 'beta'] })).status).toBe('ok');
    expect(reader.log).toHaveLength(3);
  });

  describe('facets', () => {
    const facetPage = (index: number, data: unknown, extra: Partial<ReadResult> = {}) => ({ status: 'ok', elements: pairOf(index), coverage: coverageOf(), ...(data === undefined ? {} : { data }), ...extra });
    const facetsFor = async (results: readonly unknown[], maxPages = 1) => {
      const result = resultOf(await expandHost(scriptedReader(results), { maxPages }).call({ entity: hub }));
      if (result.status === 'refused' || result.status === 'failed') throw new Error('expected a result');
      return { status: result.status, facets: result.output['facets'] };
    };

    it('keeps the valid entries in order with their full labels and drops the invalid ones', async () => {
      const good1 = { by: 'entityType', value: 'alpha', count: exact(6, 'page') };
      const good2 = { by: 'relationshipType', value: 'rel-b', count: { quality: 'unknown', scope: 'page' } };
      const good3 = { by: 'entityType', value: 'beta', count: { quality: 'estimated', value: 4, scope: 'page', observedAt: '2026-01-02T00:00:00Z' } };
      const bad = [
        { by: 'color', value: 'x', count: exact(1) },
        { by: 'entityType', value: '', count: exact(1) },
        { by: 'entityType', value: 'beta', count: { quality: 'estimated', value: 4, scope: 'page', observedAt: '2026-02-30T00:00:00Z' } },
        { by: 'entityType', value: 'beta', count: { quality: 'unknown', value: 4, scope: 'page' } },
        'text',
      ];
      expect((await facetsFor([facetPage(0, { facets: [good1, ...bad, good2, good3] })])).facets).toEqual([good1, good2, good3]);
    });

    it.each([['missing', undefined], ['not an array', { facets: 'x' }], ['all invalid', { facets: [{ by: 'x' }] }]])('has no facets when the data is %s', async (_name, data) => {
      expect((await facetsFor([facetPage(0, data)])).facets).toBeUndefined();
    });

    it('keeps them for one retained page, also when a later read failed (partial), and has none when two pages are retained', async () => {
      const data = { facets: [{ by: 'entityType', value: 'alpha', count: exact(6, 'page') }] };
      const kept = await facetsFor([facetPage(0, data, { continuation: 'next' }), { status: 'failed', code: 'down' }], 2);
      expect(kept).toEqual({ status: 'partial', facets: data.facets });
      expect((await facetsFor([facetPage(0, data, { continuation: 'next' }), facetPage(1, undefined)], 2)).facets).toBeUndefined();
    });
  });
});

describe('story 4: the contract suite, extension cases and the documented API', () => {
  const graphTool = () => expandToolFor(createExpandGraphReader({ neighbours: 12, pageSize: 30 }), { maxPages: 1, pageSize: 30 });
  const droppingEdges = (tool: ToolImplementation): ToolImplementation => ({
    ...tool,
    run: async (args, control) => {
      const result = await tool.run(args, control);
      return result.status === 'ok' ? { ...result, output: { ...result.output, edges: [] } } : result;
    },
  });
  const outputChanged = (tool: ToolImplementation): ToolImplementation => {
    const descriptor = { ...EXPAND_TOOL_DESCRIPTOR, outputSchema: { ...EXPAND_TOOL_DESCRIPTOR.outputSchema, properties: { ...EXPAND_TOOL_DESCRIPTOR.outputSchema.properties, extra: { type: 'string' } } } };
    return { ...tool, descriptor };
  };
  const unchecked = z.strictObject({
    entity: z.strictObject({ sourceId: z.string(), entityType: z.string(), stableId: z.string() }),
    neighbourTypes: z.array(z.string()).optional(),
    relationshipTypes: z.array(z.string()).optional(),
    direction: z.enum(['out', 'in', 'any']).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    continuation: z.string().optional(),
  });

  it('passes its own contract cases, and each valid case runs to an ok result', async () => {
    expect(await toolContractFailures(graphTool(), EXPAND_CONTRACT_CASES)).toEqual([]);
    for (const input of EXPAND_CONTRACT_CASES.valid) {
      const tool = graphTool();
      const parsed = tool.schema.safeParse(input);
      expect(parsed.success).toBe(true);
      if (parsed.success) expect((await tool.run(parsed.data, controlOf())).status).toBe('ok');
    }
  });

  it('passes the behaviour suite as shipped', async () => {
    expect(await expandBehaviourFailures({ toolFor: expandToolFor })).toEqual([]);
  });

  it('names a schema change that still registers as descriptor-changed with the schema-changed detail', async () => {
    expect(await toolContractFailures(outputChanged(graphTool()), EXPAND_CONTRACT_CASES)).toContainEqual({ code: 'descriptor-changed', detail: 'schema-changed' });
  });

  it('names an invalid input that reaches run', async () => {
    const anything = { entity: z.unknown().optional(), neighbourTypes: z.unknown().optional(), relationshipTypes: z.unknown().optional(), direction: z.unknown().optional(), from: z.unknown().optional(), to: z.unknown().optional(), continuation: z.unknown().optional() };
    const failures = await toolContractFailures({ ...graphTool(), schema: z.strictObject(anything) }, { ...EXPAND_CONTRACT_CASES, valid: [] });
    expect(failures.filter((failure) => failure.code === 'invalid-input-reached-run').length).toBeGreaterThan(0);
  });

  it('catches a replacement that drops edges, and one that accepts each rule a schema cannot state', async () => {
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => droppingEdges(expandToolFor(reader, limits)) })).toContainEqual({ code: 'wrong-edges', name: 'known answer' });
    const accepting = await expandBehaviourFailures({ toolFor: (reader, limits) => ({ ...expandToolFor(reader, limits), schema: unchecked }) });
    expect(accepting).toEqual(expect.arrayContaining([
      { code: 'semantic-accepted', name: 'duplicate neighbour type' },
      { code: 'semantic-accepted', name: 'duplicate relationship type' },
      { code: 'semantic-accepted', name: 'impossible date' },
      { code: 'semantic-accepted', name: 'reversed window' },
    ]));
  });

  it('catches a replacement that ignores relationship types, one that loses coverage and one that returns a refusal for everything', async () => {
    const ignoring = (tool: ToolImplementation): ToolImplementation => ({ ...tool, run: (args, control) => tool.run(Object.fromEntries(Object.entries(args).filter(([name]) => name !== 'relationshipTypes')), control) });
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => ignoring(expandToolFor(reader, limits)) })).toContainEqual({ code: 'wrong-filter', name: 'relationship type' });
    const uncovered = (tool: ToolImplementation): ToolImplementation => ({ ...tool, run: async (args, control) => { const result = await tool.run(args, control); return result.status === 'ok' ? { status: 'ok', output: result.output, citations: result.citations } : result; } });
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => uncovered(expandToolFor(reader, limits)) })).toContainEqual({ code: 'wrong-coverage', name: 'known answer' });
    const refusing = (tool: ToolImplementation): ToolImplementation => ({ ...tool, run: async () => ({ status: 'refused', code: 'no' }) });
    expect((await expandBehaviourFailures({ toolFor: (reader, limits) => refusing(expandToolFor(reader, limits)) })).length).toBeGreaterThan(0);
  });

  it('judges references by value, not by the order of their properties', async () => {
    const reordering = (tool: ToolImplementation): ToolImplementation => ({
      ...tool,
      run: async (args, control) => {
        const result = await tool.run(args, control);
        if (result.status !== 'ok') return result;
        const neighbours = listOf(result.output, 'neighbours').map((entry) => (typeof entry === 'object' && entry !== null && 'ref' in entry && typeof entry.ref === 'object' && entry.ref !== null ? { ref: Object.fromEntries(Object.entries(entry.ref).reverse()) } : entry));
        return { ...result, output: { ...result.output, neighbours } };
      },
    });
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => reordering(expandToolFor(reader, limits)) })).toEqual([]);
  });

  it('runs a compatible replacement after replace, and a wrapper runs before the reader call', async () => {
    const reader = createExpandGraphReader({ neighbours: 3, pageSize: 5 });
    const events: string[] = [];
    const starter = expandToolFor(reader, { maxPages: 1, pageSize: 5 });
    const set = createToolSet();
    set.addStarter(starter);
    const replacement: ToolImplementation = { ...expandToolFor(reader, { maxPages: 1, pageSize: 5 }), run: async (args, control) => { events.push('replacement'); return starter.run(args, control); } };
    expect(set.replace(EXPAND_TOOL_NAME, replacement).ok).toBe(true);
    expect(set.wrap(EXPAND_TOOL_NAME, async (args, control, inner) => { events.push(`wrapper:${reader.log.length}`); return inner(args, control); }).ok).toBe(true);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: EXPAND_TOOL_NAME, args: { entity: hub } }, controlOf()))).toMatchObject({ status: 'ok' });
    expect(events).toEqual(['wrapper:0', 'replacement']);
    expect(reader.log).toHaveLength(1);
  });

  it('lets a refusal wrapper stop the call before the reader', async () => {
    const reader = createExpandGraphReader({ neighbours: 3, pageSize: 5 });
    const set = createToolSet();
    set.addStarter(expandToolFor(reader, { maxPages: 1, pageSize: 5 }));
    expect(set.wrap(EXPAND_TOOL_NAME, async () => ({ status: 'refused', code: 'not-now' })).ok).toBe(true);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: EXPAND_TOOL_NAME, args: { entity: hub } }, controlOf()))).toEqual({ status: 'refused', code: 'not-now' });
    expect(reader.log).toEqual([]);
  });

  it('catches a replacement that invents a parameter, drops the page limit, or makes up facets', async () => {
    const adding = (tool: ToolImplementation): ToolImplementation => ({ ...tool, run: (args, control) => tool.run({ ...args, direction: 'any' }, control) });
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => adding(expandToolFor(reader, limits)) })).toContainEqual({ code: 'wrong-request', name: 'known answer' });
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => expandToolFor(reader, { maxPages: limits.maxPages, pageSize: limits.pageSize + 1 }) })).toContainEqual({ code: 'wrong-request', name: 'known answer' });
    const inventing = (tool: ToolImplementation): ToolImplementation => ({ ...tool, run: async (args, control) => { const result = await tool.run(args, control); return result.status === 'ok' ? { ...result, output: { ...result.output, facets: [{ by: 'entityType', value: 'alpha', count: { quality: 'exact', value: 6, scope: 'page' } }] } } : result; } });
    expect(await expandBehaviourFailures({ toolFor: (reader, limits) => inventing(expandToolFor(reader, limits)) })).toContainEqual({ code: 'wrong-facets', name: 'made up' });
  });

  it('removes the offer when expand is dropped, and the catalogue holds the descriptors of the two registered read tools', () => {
    const set = createToolSet();
    const expand = expandToolFor(createExpandGraphReader({ neighbours: 1, pageSize: 5 }), { maxPages: 1, pageSize: 5 });
    const other = fixtureTool('read_items');
    set.addStarter(expand);
    set.addStarter(other);
    const descriptors = [expand, other].map((tool) => parseToolDescriptor(tool.descriptor)).flatMap((parsed) => (parsed.ok ? [parsed.value] : []));
    expect(descriptors.map((descriptor) => [descriptor.name, descriptor.kind])).toEqual([['expand', 'read'], ['read_items', 'read']]);
    expect(catalogueFailures(descriptors, { expected: ['expand', 'read_items'] })).toEqual([]);
    expect(set.offers().map((offer) => offer.name)).toEqual(['expand', 'read_items']);
    expect(set.drop('expand').ok).toBe(true);
    expect(set.offers().map((offer) => offer.name)).toEqual(['read_items']);
  });

  it('serves the tool from the in-memory reader with an operation of its own', async () => {
    const reader = createMemoryReader({ expand_neighbours: () => ({ pages: [{ elements: pairOf(3), coverage: coverageOf() }] }) });
    expect(refsOf(await expandHost(reader).call({ entity: hub }), 'neighbours')).toEqual(nodeRefs([3]));
  });
});
