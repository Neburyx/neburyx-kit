import { checkSentenceCitations, compileEmbeddedSchema, parseToolDescriptor, type Reader } from '@neburyx-kit/contracts';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { EXPAND_COVERAGE_KEY } from './expand-tool.ts';
import { DEFAULT_MAX_PAGES, PATHS_OPERATION, PATHS_TOOL_NAME, catalogueFailures, createPathToolSpec, createReadDispatch, createToolSet, createTurnBudget, type ToolImplementation } from './index.ts';
import { PATHS_DEFAULT_MAX_HOPS, PATHS_DEFAULT_MAX_PATHS, PATHS_MAX_HOPS_CEILING, PATHS_MAX_PATHS_CEILING, PATHS_OVER_LIMIT_CODE, PATHS_TOOL_DESCRIPTOR } from './path-tool.ts';
import { PATH_END, PATH_START, PATH_WRONG_SOURCE_CODE, createPathGraphReader, pathGraphPaths } from './testing/path-graph.ts';
import { PATH_CONTRACT_CASES, expandBehaviourFailures, pathBehaviourFailures, toolContractFailures } from './testing/index.ts';
import { controlOf } from '../test-support/loop-fixtures.ts';
import { ends, pathHost, pathToolFor } from '../test-support/path-fixtures.ts';
import { OTHER_OPERATION, coverageOf, estimated, exact, lowerBound, scriptedReader } from '../test-support/read-fixtures.ts';
import { expandToolFor, okOf, partialOf } from '../test-support/expand-fixtures.ts';

const graph = pathGraphPaths();
const refsOfPath = (path: (typeof graph)[number]) => ({ nodes: path.nodes.map((item) => item.ref), edges: path.edges.map((item) => item.ref) });
const pathsOf = (indexes: readonly number[]) => indexes.map((index) => refsOfPath(graph[index] ?? graph[0] ?? { nodes: [], edges: [] }));
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => index + from);
const slice = (indexes: readonly number[]) => {
  const chosen = indexes.map((index) => graph[index]).flatMap((path) => (path === undefined ? [] : [path]));
  const nodes = chosen.flatMap((path) => path.nodes).filter((item, at, all) => all.findIndex((other) => JSON.stringify(other.ref) === JSON.stringify(item.ref)) === at);
  const edges = chosen.flatMap((path) => path.edges);
  return { nodes: [...nodes], edges };
};
const pageOf = (indexes: readonly number[], extra: Record<string, unknown> = {}) => {
  const { nodes, edges } = slice(indexes);
  return { status: 'ok', elements: [...nodes, ...edges], coverage: coverageOf(), data: { paths: pathsOf(indexes) }, ...extra };
};
const listOf = (output: Record<string, unknown>, field: string): unknown[] => {
  const list = output[field];
  return Array.isArray(list) ? list : [];
};
const refList = (output: Record<string, unknown>, field: string) => listOf(output, field).map((entry) => (typeof entry === 'object' && entry !== null && 'ref' in entry ? entry.ref : undefined));
const emptyCoverage = { scope: 'page', retrieved: exact(0), notRetrieved: exact(0, 'not-retrieved'), uncounted: 0 } as const;

describe('story 1: the find_paths tool, its operation and a known path', () => {
  it('is not offered with no binding, a binding to an unregistered name, or to an unregistered version', () => {
    const spec = createPathToolSpec({ recordCoverage: () => 'c1' });
    const build = (bindings: Record<string, { operation: string; version?: string }>) => createReadDispatch({ operations: [PATHS_OPERATION], reader: createPathGraphReader(), budget: createTurnBudget({}), signal: new AbortController().signal, bindings, maxPages: 1 }).tool(spec);
    expect(build({})).toBeUndefined();
    expect(build({ [PATHS_TOOL_NAME]: { operation: 'unregistered' } })).toBeUndefined();
    expect(build({ [PATHS_TOOL_NAME]: { operation: PATHS_OPERATION.name, version: '9.9.9' } })).toBeUndefined();
    expect(build({ [PATHS_TOOL_NAME]: { operation: PATHS_OPERATION.name } })).toBeDefined();
  });

  it.each([
    ['a field at the root', { ...ends, extra: 1 }],
    ['a field inside an entity', { from: { ...PATH_START, extra: 1 }, to: PATH_END }],
    ['a query field', { ...ends, query: 'free text' }],
    ['another registered operation named as operation', { ...ends, operation: 'other_items' }],
    ['an entity missing a field', { from: { sourceId: 'fixture', entityType: 'thing' }, to: PATH_END }],
    ['an empty string in an entity', { from: { ...PATH_START, stableId: '' }, to: PATH_END }],
    ['an empty continuation', { ...ends, continuation: '' }],
    ['the same entity twice', { from: PATH_START, to: PATH_START }],
    ['entities of two sources', { from: PATH_START, to: { ...PATH_END, sourceId: 'other' } }],
  ])('fails %s with invalid-arguments and never reads, though both operations are registered', async (_name, args) => {
    const reader = createPathGraphReader();
    const host = pathHost(reader, { extraOperations: [OTHER_OPERATION] });
    expect(await host.call(args)).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it('sends the bound operation and version with the entities and the default bounds only, and maps the known paths exactly', async () => {
    const reader = scriptedReader([pageOf([0])]);
    const result = okOf(await pathHost(reader).call(ends));
    expect(reader.requests).toHaveLength(1);
    expect(reader.requests[0]).toMatchObject({ operation: 'find_paths_between', version: '1.0.0' });
    expect(reader.requests[0]?.parameters).toEqual({ ...ends, maxHops: PATHS_DEFAULT_MAX_HOPS, maxPaths: PATHS_DEFAULT_MAX_PATHS });
    const { nodes, edges } = slice([0]);
    expect(result.output['paths']).toEqual(pathsOf([0]));
    expect(result.output['nodes']).toEqual(nodes.map((item) => ({ ref: item.ref })));
    expect(result.output['edges']).toEqual(edges.map((item) => ({ ref: item.ref, from: item.from, to: item.to, direction: 'directed' })));
    expect(result.coverage).toEqual(coverageOf());
    expect(result.citations).toEqual([...nodes.map((item) => item.ref), ...edges.map((item) => item.ref)].map((ref) => ({ kind: 'element', ref })));
  });

  it('answers the default request on the graph reader with the known paths within four edges and a labelled hop-limit stop', async () => {
    const reader = createPathGraphReader();
    const result = partialOf(await pathHost(reader).call(ends));
    expect(result.output['paths']).toEqual(pathsOf(range(0, 7)));
    expect(result.omitted).toEqual([{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'not-retrieved' } }]);
    expect(result.coverage?.notRetrieved).toEqual({ quality: 'unknown', scope: 'not-retrieved' });
  });

  it('has an operation closed at every depth with no query field, and a descriptor the contracts accept', () => {
    expect(JSON.stringify(PATHS_OPERATION.parameters)).not.toMatch(/query|cypher|sql/iu);
    const open: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (typeof node !== 'object' || node === null) return;
      if ('type' in node && node.type === 'object' && !('additionalProperties' in node && node.additionalProperties === false)) open.push(path);
      for (const [name, inner] of Object.entries(node)) walk(inner, `${path}.${name}`);
    };
    walk(PATHS_OPERATION.parameters, 'parameters');
    expect(open).toEqual([]);
    expect(parseToolDescriptor(PATHS_TOOL_DESCRIPTOR).ok).toBe(true);
    expect(PATHS_TOOL_DESCRIPTOR).toMatchObject({ kind: 'read', costClass: 'medium' });
  });

  describe('the output schema of the descriptor', () => {
    const compiled = compileEmbeddedSchema(PATHS_TOOL_DESCRIPTOR.outputSchema);
    const check = (output: unknown): boolean => (compiled.ok ? compiled.compiled.check(output) : false);
    const stored = { form: 'stored', sourceId: 'fixture', type: 'link', from: 'thing', to: 'thing', stableId: 'e' };
    const edgeWith = (ref: unknown) => ({ ref, from: PATH_START, to: PATH_END, direction: 'directed' });

    it('accepts a stored and an aggregate reference and paths of nodes and edges', () => {
      expect(check({ nodes: [], edges: [edgeWith(stored)], paths: [{ nodes: [PATH_START, PATH_END], edges: [stored] }] })).toBe(true);
      expect(check({ nodes: [], edges: [edgeWith({ form: 'aggregate', sourceId: 'fixture', type: 'link', from: PATH_START, to: PATH_END })] })).toBe(true);
    });

    it.each([
      ['a reference of no known form', { nodes: [], edges: [edgeWith({ form: 'invalid' })] }],
      ['a path with no edges key', { nodes: [], edges: [], paths: [{ nodes: [] }] }],
      ['a coverage key of the wrong form', { nodes: [], edges: [], coverageKey: 'x1' }],
    ])('refuses %s', (_name, output) => {
      expect(check(output)).toBe(false);
    });
  });

  it('answers a single empty page with its own coverage key, a coverage citation and a record that passes the citation check', async () => {
    const host = pathHost(scriptedReader([{ status: 'ok', elements: [], coverage: emptyCoverage, data: { paths: [] } }]));
    const result = okOf(await host.call(ends));
    expect(result.output).toEqual({ paths: [], nodes: [], edges: [], coverageKey: 'c1' });
    expect(result.citations).toEqual([{ kind: 'coverage', key: 'c1' }]);
    expect(result.coverage).toEqual(emptyCoverage);
    expect(checkSentenceCitations({ citations: result.citations, reads: host.recorded.map((entry) => ({ kind: 'coverage', key: entry.key, coverage: entry.coverage })) })).toEqual([]);
  });

  it('gives two empty results with different coverage, one with a continuation, different keys that each resolve to that result\'s exact coverage', async () => {
    const second = { scope: 'page', retrieved: exact(0), notRetrieved: lowerBound(7, 'not-retrieved'), uncounted: 0 } as const;
    const host = pathHost(scriptedReader([{ status: 'ok', elements: [], coverage: emptyCoverage }, { status: 'ok', elements: [], coverage: second, continuation: 'more' }]));
    const a = okOf(await host.call(ends));
    const b = okOf(await host.call(ends));
    expect(a.output).toEqual({ nodes: [], edges: [], coverageKey: 'c1' });
    expect([a.output['coverageKey'], b.output['coverageKey']]).toEqual(['c1', 'c2']);
    expect(a.citations).toEqual([{ kind: 'coverage', key: 'c1' }]);
    expect(b.citations).toEqual([{ kind: 'coverage', key: 'c2' }]);
    expect(host.recorded).toEqual([{ key: 'c1', coverage: a.coverage }, { key: 'c2', coverage: b.coverage }]);
    expect(host.recorded.every((entry) => EXPAND_COVERAGE_KEY.test(entry.key))).toBe(true);
    expect(b.output['continuation']).toBe('more');
    expect(checkSentenceCitations({ citations: [...a.citations, ...b.citations], reads: host.recorded.map((entry) => ({ kind: 'coverage', key: entry.key, coverage: entry.coverage })) })).toEqual([]);
  });

  it('fails a result whose recorder gave a key of the wrong form', async () => {
    const dispatch = createReadDispatch({ operations: [PATHS_OPERATION], reader: scriptedReader([{ status: 'ok', elements: [], coverage: emptyCoverage }]), budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { find_paths: { operation: 'find_paths_between' } }, maxPages: 1 });
    const tool = dispatch.tool(createPathToolSpec({ recordCoverage: () => 'bad key' }));
    const set = createToolSet();
    if (tool !== undefined) set.addStarter(tool);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: 'find_paths', args: ends }, controlOf()))).toEqual({ status: 'failed', code: 'invalid-coverage-key' });
  });

  it.each([
    [{ status: 'refused', code: 'not-allowed' }],
    [{ status: 'failed', code: 'source-down' }],
  ])('gives a first-request %j as that status and code only, and a rejected reader rejects', async (result) => {
    expect(await pathHost(scriptedReader([result])).call(ends)).toEqual(result);
    await expect(pathHost(scriptedReader([new Error('down')])).call(ends)).rejects.toThrow();
  });

  it('refuses entities of a source the reader is not bound to and returns no data', async () => {
    const other = { sourceId: 'other', entityType: 'thing', stableId: 'a' };
    expect(await pathHost(createPathGraphReader()).call({ from: other, to: { ...other, stableId: 'z' } })).toEqual({ status: 'refused', code: PATH_WRONG_SOURCE_CODE });
  });
});

describe('story 2: hop and path limits, partial labels and the budget', () => {
  it.each([
    ['maxHops below one', { maxHops: 0 }],
    ['maxHops over the ceiling', { maxHops: PATHS_MAX_HOPS_CEILING + 1 }],
    ['maxPaths below one', { maxPaths: 0 }],
    ['maxPaths over the ceiling', { maxPaths: PATHS_MAX_PATHS_CEILING + 1 }],
    ['maxHops that is not a whole number', { maxHops: 2.5 }],
    ['maxPaths given as a string', { maxPaths: '5' }],
    ['a pageSize', { pageSize: 500 }],
    ['a maxPages', { maxPages: 500 }],
    ['limits', { limits: { pageSize: 500 } }],
  ])('fails %s with invalid-arguments and an empty log', async (_name, extra) => {
    const reader = createPathGraphReader();
    expect(await pathHost(reader).call({ ...ends, ...extra })).toEqual({ status: 'failed', code: 'invalid-arguments' });
    expect(reader.log).toEqual([]);
  });

  it.each([
    [1, 1],
    [PATHS_MAX_HOPS_CEILING, PATHS_MAX_PATHS_CEILING],
  ])('sends exactly maxHops %i and maxPaths %i to the reader', async (maxHops, maxPaths) => {
    const reader = scriptedReader([pageOf([0])]);
    await pathHost(reader).call({ ...ends, maxHops, maxPaths });
    expect(reader.requests[0]?.parameters).toEqual({ ...ends, maxHops, maxPaths });
  });

  it('returns a path of exactly maxHops edges and none longer, and at most maxPaths shortest first, on the graph reader', async () => {
    const hops = partialOf(await pathHost(createPathGraphReader()).call({ ...ends, maxHops: 2 }));
    expect(hops.output['paths']).toEqual(pathsOf(range(0, 6)));
    const exactly = partialOf(await pathHost(createPathGraphReader()).call({ ...ends, maxHops: 3 }));
    expect(exactly.output['paths']).toEqual(pathsOf(range(0, 7)));
    expect(partialOf(await pathHost(createPathGraphReader()).call({ ...ends, maxHops: 3, maxPaths: 2 })).output['paths']).toEqual(pathsOf([0, 1]));
  });

  it('carries a reader stop at the path limit and at the hop limit with the reader\'s codes, labels, paths and continuation', async () => {
    const atPaths = { ...pageOf([0, 1], { continuation: 'resume' }), status: 'partial', notRead: [{ code: 'limit-paths', count: lowerBound(4, 'not-retrieved') }] };
    const stopped = partialOf(await pathHost(scriptedReader([atPaths])).call({ ...ends, maxPaths: 2 }));
    expect(stopped.omitted).toEqual([{ code: 'limit-paths', count: lowerBound(4, 'not-retrieved') }]);
    expect(stopped.output['paths']).toEqual(pathsOf([0, 1]));
    expect(stopped.output['continuation']).toBe('resume');
    const atHops = { ...pageOf([0]), status: 'partial', notRead: [{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'not-retrieved' } }] };
    expect(partialOf(await pathHost(scriptedReader([atHops])).call(ends)).omitted).toEqual([{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'not-retrieved' } }]);
  });

  it('resumes with the first token and the same parameters, and the exact second slice comes back disjoint from the first', async () => {
    const first = { ...pageOf([0, 1], { continuation: 'resume' }), status: 'partial', notRead: [{ code: 'limit-paths', count: lowerBound(2, 'not-retrieved') }] };
    const reader = scriptedReader([first, pageOf([2, 3])]);
    const host = pathHost(reader);
    const one = partialOf(await host.call({ ...ends, maxPaths: 2 }));
    const two = okOf(await host.call({ ...ends, maxPaths: 2, continuation: one.output['continuation'] }));
    expect(reader.requests[1]?.continuation).toBe('resume');
    expect(reader.requests[1]?.parameters).toEqual(reader.requests[0]?.parameters);
    expect(two.output['paths']).toEqual(pathsOf([2, 3]));
    expect(JSON.stringify(two.output['paths'])).not.toContain(JSON.stringify(pathsOf([0])[0]));
  });

  it('resumes on the graph reader and refuses a made-up token or one for other parameters', async () => {
    const host = pathHost(createPathGraphReader());
    expect(await host.call({ ...ends, maxPaths: 2, continuation: 'made-up' })).toEqual({ status: 'refused', code: 'invalid-continuation' });
    const first = partialOf(await host.call({ ...ends, maxHops: 8, maxPaths: 3 }));
    expect(first.output['paths']).toEqual(pathsOf([0, 1, 2]));
    expect(first.output['continuation']).toBe('path-1');
    expect(await host.call({ ...ends, maxHops: 7, maxPaths: 3, continuation: 'path-1' })).toEqual({ status: 'refused', code: 'invalid-continuation' });
    expect(partialOf(await host.call({ ...ends, maxHops: 8, maxPaths: 3, continuation: 'path-1' })).output['paths']).toEqual(pathsOf([3, 4, 5]));
  });

  it('turns an exact remainder at the page limit into a lower bound of the same value, with maxPages 1 and a continuation', async () => {
    const page = pageOf([0], { coverage: coverageOf({ notRetrieved: exact(40, 'not-retrieved') }), continuation: 'next' });
    const reader = scriptedReader([page, page]);
    const result = okOf(await pathHost(reader, { maxPages: 1 }).call(ends));
    expect(reader.requests).toHaveLength(1);
    expect(result.output['continuation']).toBe('next');
    expect(result.coverage?.notRetrieved).toEqual(lowerBound(40, 'not-retrieved'));
  });

  it('merges two pages: sums retrieved to a lower bound, takes the last remainder alone, and an estimated last remainder is unknown', async () => {
    const one = pageOf([0], { coverage: coverageOf({ retrieved: exact(4), notRetrieved: exact(30, 'not-retrieved') }), continuation: 't1' });
    const two = pageOf([1], { coverage: coverageOf({ retrieved: lowerBound(5), notRetrieved: exact(11, 'not-retrieved') }) });
    const merged = okOf(await pathHost(scriptedReader([one, two]), { maxPages: 2 }).call(ends));
    expect(merged.coverage?.retrieved).toEqual(lowerBound(9));
    expect(merged.coverage?.notRetrieved).toEqual(lowerBound(11, 'not-retrieved'));
    const guessed = pageOf([1], { coverage: coverageOf({ notRetrieved: estimated(9, 'not-retrieved') }) });
    expect(okOf(await pathHost(scriptedReader([one, guessed]), { maxPages: 2 }).call(ends)).coverage?.notRetrieved).toEqual({ quality: 'unknown', scope: 'not-retrieved' });
  });

  it('stops at a page with uncounted entities after one call and keeps its continuation', async () => {
    const reader = scriptedReader([pageOf([0], { coverage: coverageOf({ uncounted: 2 }), continuation: 't1' }), pageOf([1])]);
    const result = okOf(await pathHost(reader, { maxPages: 2 }).call(ends));
    expect(reader.requests).toHaveLength(1);
    expect(result.output['continuation']).toBe('t1');
  });

  it('keeps the first page, its paths, coverage and token when the budget allows one read, and charges one read per call', async () => {
    const reader = scriptedReader([pageOf([0, 1], { continuation: 'resume' }), pageOf([2])]);
    const result = partialOf(await pathHost(reader, { maxPages: 2, reads: 1 }).call(ends));
    expect(reader.requests).toHaveLength(1);
    expect(result.omitted).toEqual([{ code: 'budget' }]);
    expect(result.output['continuation']).toBe('resume');
    expect(result.output['paths']).toEqual(pathsOf([0, 1]));
    expect(result.coverage).toEqual(coverageOf());
    const twoReads = scriptedReader([pageOf([0], { continuation: 'a' }), pageOf([1])]);
    const host = pathHost(twoReads, { maxPages: 2, reads: 2 });
    okOf(await host.call(ends));
    expect(twoReads.requests).toHaveLength(2);
    expect(await host.call(ends)).toEqual({ status: 'refused', code: 'budget' });
    expect(twoReads.requests).toHaveLength(2);
  });

  it('refuses with the budget code and does not read when no read is left', async () => {
    const reader = createPathGraphReader();
    expect(await pathHost(reader, { reads: 0 }).call(ends)).toEqual({ status: 'refused', code: 'budget' });
    expect(reader.log).toEqual([]);
  });

  it('sends the host\'s pageSize with each request when the host set one', async () => {
    const reader = createPathGraphReader();
    await pathHost(reader, { pageSize: 25 }).call({ ...ends, maxHops: 2 });
    expect(reader.log.map((request) => request.limits)).toEqual([{ pageSize: 25 }]);
  });

  it('follows an ok page with a continuation up to the second page at the default maxPages and loses paths, with from and to once', async () => {
    const reader = scriptedReader([pageOf([0], { continuation: 'a' }), pageOf([1])]);
    const result = okOf(await pathHost(reader, { maxPages: DEFAULT_MAX_PAGES }).call(ends));
    expect(reader.requests).toHaveLength(2);
    expect(result.output['paths']).toBeUndefined();
    const { nodes, edges } = slice([0, 1]);
    expect(refList(result.output, 'nodes')).toEqual(nodes.map((item) => item.ref));
    expect(refList(result.output, 'edges')).toEqual(edges.map((item) => item.ref));
    expect(result.citations).toHaveLength(nodes.length + edges.length);
  });

  it('keeps the first maxPaths valid paths and says how many it dropped when the reader returned more', async () => {
    const result = partialOf(await pathHost(scriptedReader([pageOf([0, 1, 2])])).call({ ...ends, maxPaths: 2 }));
    expect(result.output['paths']).toEqual(pathsOf([0, 1]));
    expect(result.omitted).toEqual([{ code: PATHS_OVER_LIMIT_CODE, count: exact(1, 'page') }]);
  });

  it('adds the dropped count to the reader\'s own omissions', async () => {
    const page = { ...pageOf([0, 1, 2]), status: 'partial', notRead: [{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'not-retrieved' } }] };
    expect(partialOf(await pathHost(scriptedReader([page])).call({ ...ends, maxPaths: 1 })).omitted).toEqual([{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'not-retrieved' } }, { code: PATHS_OVER_LIMIT_CODE, count: exact(2, 'page') }]);
  });
});

describe('story 3: valid paths only, from the reader\'s data', () => {
  const connected = pathsOf([0])[0];
  const withData = (paths: unknown, indexes: readonly number[] = [0]) => pathHost(scriptedReader([pageOf(indexes, { data: { paths } })]));
  const keptOf = async (paths: unknown, indexes: readonly number[] = [0]) => okOf(await withData(paths, indexes).call(ends)).output['paths'];

  it('keeps a valid path and drops each kind of invalid one', async () => {
    const [a, mid, z] = connected?.nodes ?? [];
    const [first, second] = connected?.edges ?? [];
    const other = pathsOf([1])[0];
    const invalid = [
      { nodes: [a, z], edges: [] },
      { nodes: [a, mid], edges: [first, second] },
      { nodes: [mid, a, z].slice(0, 3), edges: [first, second] },
      { nodes: [a, mid, mid], edges: [first, second] },
      { nodes: [a, mid], edges: [first] },
      { nodes: [a, mid, z], edges: [first, other?.edges[1]] },
      { nodes: [a, { ...z, stableId: 'unknown' }, z], edges: [first, second] },
    ];
    expect(await keptOf([...invalid, connected], [0, 1])).toEqual([connected]);
  });

  it('keeps a path longer than maxHops out, and one with a repeated node', async () => {
    const result = okOf(await pathHost(scriptedReader([pageOf([6])])).call({ ...ends, maxHops: 2 }));
    expect(result.output['paths']).toEqual([]);
    const [a, mid, z] = connected?.nodes ?? [];
    const [first, second] = connected?.edges ?? [];
    expect(await keptOf([{ nodes: [a, mid, a, z], edges: [first, first, second] }])).toEqual([]);
  });

  it('drops a path that repeats a node although every other rule holds', async () => {
    const [a, mid, z] = pathsOf([0])[0]?.nodes ?? [];
    const [mid2] = (pathsOf([1])[0]?.nodes ?? []).slice(1);
    const [first, second] = pathsOf([0])[0]?.edges ?? [];
    const [third, fourth] = pathsOf([1])[0]?.edges ?? [];
    expect(await keptOf([{ nodes: [a, mid, a, mid2, z], edges: [first, first, third, fourth] }, { nodes: [a, mid, z], edges: [first, second] }], [0, 1])).toEqual([{ nodes: [a, mid, z], edges: [first, second] }]);
  });

  it('drops a path through a node the reader did not return, although the edges joining it are there', async () => {
    const page = pageOf([0]);
    const [, mid] = pathsOf([0])[0]?.nodes ?? [];
    const without = { ...page, elements: page.elements.filter((element) => !('ref' in element && JSON.stringify(element.ref) === JSON.stringify(mid))) };
    expect(okOf(await pathHost(scriptedReader([without])).call(ends)).output['paths']).toEqual([]);
  });

  it('compares references by value, ignoring the order of their properties', async () => {
    const reorder = (ref: object) => Object.fromEntries(Object.entries(ref).reverse());
    const swapped = { nodes: (connected?.nodes ?? []).map(reorder), edges: (connected?.edges ?? []).map(reorder) };
    expect(await keptOf([swapped])).toEqual([swapped]);
  });

  it('keeps an edge that runs against the path direction', async () => {
    const reversed = pathsOf([5])[0];
    expect(await keptOf([reversed], [5])).toEqual([reversed]);
  });

  it.each([
    ['absent', undefined, undefined],
    ['not an array', { paths: 'x' }, undefined],
    ['an empty list', { paths: [] }, []],
    ['only invalid entries', { paths: [{ nodes: [], edges: [] }, 'text', { nodes: 1 }] }, []],
  ])('gives %s as the result it should, keeping nodes and edges', async (_name, data, expected) => {
    const result = okOf(await pathHost(scriptedReader([pageOf([0], { data })])).call(ends));
    expect(result.output['paths']).toEqual(expected);
    expect(listOf(result.output, 'nodes')).toHaveLength(3);
    expect(listOf(result.output, 'edges')).toHaveLength(2);
  });

  it('has no paths when two pages are retained, and keeps them as partial when one page is retained and a later read failed', async () => {
    const merged = okOf(await pathHost(scriptedReader([pageOf([0], { continuation: 'next' }), pageOf([1])]), { maxPages: 2 }).call(ends));
    expect(merged.output['paths']).toBeUndefined();
    const later = partialOf(await pathHost(scriptedReader([pageOf([0], { continuation: 'next' }), { status: 'failed', code: 'down' }]), { maxPages: 2 }).call(ends));
    expect(later.output['paths']).toEqual(pathsOf([0]));
  });
});

describe('story 4: the contract suite, extension cases and the documented API', () => {
  const graphTool = () => pathToolFor(createPathGraphReader(), { maxPages: 1, pageSize: 30 });
  const unchecked = z.strictObject({ from: z.unknown().optional(), to: z.unknown().optional(), maxHops: z.unknown().optional(), maxPaths: z.unknown().optional(), continuation: z.unknown().optional() });
  const withRun = (tool: ToolImplementation, change: (result: Awaited<ReturnType<ToolImplementation['run']>>) => Awaited<ReturnType<ToolImplementation['run']>>): ToolImplementation => ({ ...tool, run: async (args, control) => change(await tool.run(args, control)) });

  it('passes its own contract cases, and each valid case runs to a result that is not a failure', async () => {
    expect(await toolContractFailures(graphTool(), PATH_CONTRACT_CASES)).toEqual([]);
    for (const input of PATH_CONTRACT_CASES.valid) {
      const tool = graphTool();
      const parsed = tool.schema.safeParse(input);
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(['ok', 'partial']).toContain((await tool.run(parsed.data, controlOf())).status);
    }
  });

  it('passes the behaviour suite as shipped', async () => {
    expect(await pathBehaviourFailures({ toolFor: pathToolFor })).toEqual([]);
  });

  it('names a schema change that still registers as descriptor-changed, and an invalid input that reaches run', async () => {
    const changed = { ...graphTool(), descriptor: { ...PATHS_TOOL_DESCRIPTOR, outputSchema: { ...PATHS_TOOL_DESCRIPTOR.outputSchema, properties: { ...PATHS_TOOL_DESCRIPTOR.outputSchema.properties, extra: { type: 'string' } } } } };
    expect(await toolContractFailures(changed, PATH_CONTRACT_CASES)).toContainEqual({ code: 'descriptor-changed', detail: 'schema-changed' });
    const failures = await toolContractFailures({ ...graphTool(), schema: unchecked }, { ...PATH_CONTRACT_CASES, valid: [] });
    expect(failures.filter((failure) => failure.code === 'invalid-input-reached-run').length).toBeGreaterThan(0);
  });

  it('catches a replacement that drops a path, loses a partial, lies about coverage, or invents a path', async () => {
    expect(await pathBehaviourFailures({ toolFor: (reader, limits) => withRun(pathToolFor(reader, limits), (result) => (result.status === 'ok' || result.status === 'partial' ? { ...result, output: { ...result.output, paths: listOf(result.output, 'paths').slice(1) } } : result)) })).toContainEqual({ code: 'wrong-paths', name: 'known paths' });
    const calm = await pathBehaviourFailures({ toolFor: (reader, limits) => withRun(pathToolFor(reader, limits), (result) => (result.status === 'partial' ? { status: 'ok', output: result.output, citations: result.citations, ...(result.coverage === undefined ? {} : { coverage: result.coverage }) } : result)) });
    expect(calm).toContainEqual({ code: 'wrong-partial', name: 'longer path out of reach' });
    const lying = await pathBehaviourFailures({ toolFor: (reader, limits) => withRun(pathToolFor(reader, limits), (result) => (result.status === 'ok' || result.status === 'partial' ? { ...result, coverage: { scope: 'page', retrieved: exact(1), notRetrieved: exact(0, 'not-retrieved'), uncounted: 0 } } : result)) });
    expect(lying).toContainEqual({ code: 'wrong-coverage', name: 'known paths' });
  });

  it('catches a replacement that sends other bounds, accepts the rules a schema cannot state, or keeps a path that does not connect', async () => {
    const defaults = (tool: ToolImplementation): ToolImplementation => ({ ...tool, run: (args, control) => tool.run({ ...args, maxHops: PATHS_DEFAULT_MAX_HOPS + 1 }, control) });
    expect(await pathBehaviourFailures({ toolFor: (reader, limits) => defaults(pathToolFor(reader, limits)) })).toContainEqual({ code: 'wrong-request', name: 'known paths' });
    const accepting = await pathBehaviourFailures({ toolFor: (reader, limits) => ({ ...pathToolFor(reader, limits), schema: z.strictObject({ from: z.unknown(), to: z.unknown(), maxHops: z.unknown().optional(), maxPaths: z.unknown().optional(), continuation: z.unknown().optional() }) }) });
    expect(accepting).toEqual(expect.arrayContaining([{ code: 'semantic-accepted', name: 'the same entity twice' }, { code: 'semantic-accepted', name: 'two sources' }]));
  });

  it('names every failure code with a replacement that breaks exactly that rule', async () => {
    const lists = (change: (output: Record<string, unknown>) => Record<string, unknown>) => (tool: ToolImplementation) => withRun(tool, (result) => (result.status === 'ok' || result.status === 'partial' ? { ...result, output: change(result.output) } : result));
    const codes = async (toolFor: (reader: Reader, limits: { maxPages: number; pageSize: number }) => ToolImplementation) => (await pathBehaviourFailures({ toolFor })).map((failure) => failure.code);
    const via = (wrap: (tool: ToolImplementation) => ToolImplementation) => (reader: Reader, limits: { maxPages: number; pageSize: number }) => wrap(pathToolFor(reader, limits));
    expect(await codes(via(lists((output) => ({ ...output, nodes: [] }))))).toContain('wrong-nodes');
    expect(await codes(via(lists((output) => ({ ...output, edges: [] }))))).toContain('wrong-edges');
    expect(await codes(via((tool) => withRun(tool, (result) => (result.status === 'ok' || result.status === 'partial' ? { ...result, citations: result.citations.slice(1) } : result))))).toContain('wrong-citations');
    expect(await codes(via((tool) => ({ ...tool, run: (args, control) => tool.run({ ...args, maxHops: PATHS_MAX_HOPS_CEILING }, control) })))).toContain('wrong-limit');
    expect(await codes(via((tool) => ({ ...tool, run: (args, control) => tool.run({ ...args, maxPaths: PATHS_MAX_PATHS_CEILING }, control) })))).toContain('wrong-over-limit');
    expect(await codes(via((tool) => ({ ...tool, run: (args, control) => tool.run({ ...args, continuation: undefined }, control) })))).toContain('wrong-paging');
    expect(await codes(via(lists(({ coverageKey: _dropped, ...output }) => output)))).toContain('wrong-empty');
    expect(await codes(via((tool) => withRun(tool, (result) => (result.status === 'refused' ? { status: 'ok', output: { nodes: [], edges: [] }, citations: [] } : result))))).toContain('wrong-source');
    const believing = (reader: Reader, limits: { maxPages: number; pageSize: number }) => pathToolFor(reader, limits, (spec) => ({ ...spec, toResult: (read, args) => {
      const result = spec.toResult(read, args);
      return result.status === 'ok' || result.status === 'partial' ? { ...result, output: { ...result.output, paths: read.data?.['paths'] } } : result;
    } }));
    expect(await codes(believing)).toEqual(expect.arrayContaining(['wrong-made-up', 'wrong-limit', 'wrong-over-limit']));
  });

  it('names a request that omits the bounds, adds a field or drops the page size', async () => {
    const withParameters = (change: (parameters: Record<string, unknown>) => Record<string, unknown>) => (reader: Reader, limits: { maxPages: number; pageSize: number }) => pathToolFor(reader, limits, (spec) => ({ ...spec, toParameters: (args) => change(spec.toParameters(args)) }));
    const wrongRequest = { code: 'wrong-request', name: 'known paths' };
    expect(await pathBehaviourFailures({ toolFor: withParameters(({ from, to }) => ({ from, to })) })).toContainEqual(wrongRequest);
    expect(await pathBehaviourFailures({ toolFor: withParameters((parameters) => ({ ...parameters, query: 'x' })) })).toContainEqual(wrongRequest);
    expect(await pathBehaviourFailures({ toolFor: (reader, limits) => pathToolFor(reader, { ...limits, pageSize: limits.pageSize + 1 }) })).toContainEqual(wrongRequest);
  });

  it('judges references by value, not by the order of their properties', async () => {
    const reorder = (ref: object) => Object.fromEntries(Object.entries(ref).reverse());
    const reordering = (tool: ToolImplementation): ToolImplementation =>
      withRun(tool, (result) => {
        if (result.status !== 'ok' && result.status !== 'partial') return result;
        const nodes = listOf(result.output, 'nodes').map((entry) => (typeof entry === 'object' && entry !== null && 'ref' in entry && typeof entry.ref === 'object' && entry.ref !== null ? { ref: reorder(entry.ref) } : entry));
        return { ...result, output: { ...result.output, nodes } };
      });
    expect(await pathBehaviourFailures({ toolFor: (reader, limits) => reordering(pathToolFor(reader, limits)) })).toEqual([]);
  });

  it('runs a compatible replacement after replace, and a logging wrapper and a refusal wrapper run before the reader call', async () => {
    const reader = createPathGraphReader();
    const events: string[] = [];
    const starter = pathToolFor(reader, { maxPages: 1, pageSize: 5 });
    const set = createToolSet();
    set.addStarter(starter);
    const replacement: ToolImplementation = { ...pathToolFor(reader, { maxPages: 1, pageSize: 5 }), run: async (args, control) => { events.push('replacement'); return starter.run(args, control); } };
    expect(set.replace(PATHS_TOOL_NAME, replacement).ok).toBe(true);
    expect(set.wrap(PATHS_TOOL_NAME, async (args, control, inner) => { events.push(`wrapper:${reader.log.length}`); return inner(args, control); }).ok).toBe(true);
    expect(JSON.parse(await set.dispatch({ callId: 'c', name: PATHS_TOOL_NAME, args: { ...ends, maxHops: 8 } }, controlOf()))).toMatchObject({ status: 'ok' });
    expect(events).toEqual(['wrapper:0', 'replacement']);
    expect(reader.log).toHaveLength(1);
    const refusing = createPathGraphReader();
    const guarded = createToolSet();
    guarded.addStarter(pathToolFor(refusing, { maxPages: 1, pageSize: 5 }));
    guarded.wrap(PATHS_TOOL_NAME, async () => ({ status: 'refused', code: 'not-now' }));
    expect(JSON.parse(await guarded.dispatch({ callId: 'c', name: PATHS_TOOL_NAME, args: ends }, controlOf()))).toEqual({ status: 'refused', code: 'not-now' });
    expect(refusing.log).toEqual([]);
  });

  it('removes the offer when find_paths is dropped, and the catalogue holds the descriptors of expand and find_paths', () => {
    const set = createToolSet();
    const paths = graphTool();
    const expand = expandToolFor(createPathGraphReader(), { maxPages: 1, pageSize: 5 });
    set.addStarter(paths);
    set.addStarter(expand);
    const descriptors = [paths, expand].map((tool) => parseToolDescriptor(tool.descriptor)).flatMap((parsed) => (parsed.ok ? [parsed.value] : []));
    expect(descriptors.map((descriptor) => [descriptor.name, descriptor.kind])).toEqual([['find_paths', 'read'], ['expand', 'read']]);
    expect(catalogueFailures(descriptors, { expected: ['find_paths', 'expand'] })).toEqual([]);
    expect(set.offers().map((offer) => offer.name)).toEqual(['find_paths', 'expand']);
    expect(set.drop('find_paths').ok).toBe(true);
    expect(set.offers().map((offer) => offer.name)).toEqual(['expand']);
  });

  it('leaves the expand suite passing after the shared exports', async () => {
    expect(await expandBehaviourFailures({ toolFor: expandToolFor })).toEqual([]);
  });
});
