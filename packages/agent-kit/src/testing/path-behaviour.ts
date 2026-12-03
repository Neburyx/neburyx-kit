import { parseToolResult, type ProjectionEdge, type ProjectionNode, type ReadResult, type Reader, type ToolResult } from '@neburyx-kit/contracts';
import type { AgentControl } from '../offer.ts';
import { PATHS_DEFAULT_MAX_HOPS, PATHS_DEFAULT_MAX_PATHS, PATHS_OVER_LIMIT_CODE } from '../path-tool.ts';
import type { ToolImplementation } from '../tool-set.ts';
import { PATH_END, PATH_START, PATH_WRONG_SOURCE_CODE, createPathGraphReader, pathGraphPaths, type PathGraphReader } from './path-graph.ts';

/** What a fork supplies: its `find_paths` tool built over the reader the suite gives it, with the host's page limits. */
export interface PathBehaviourFixture {
  readonly toolFor: (reader: Reader, limits: { readonly maxPages: number; readonly pageSize: number }) => ToolImplementation;
}

export type PathBehaviourCode = 'wrong-paths' | 'wrong-nodes' | 'wrong-edges' | 'wrong-request' | 'wrong-coverage' | 'wrong-limit' | 'wrong-partial' | 'wrong-paging' | 'semantic-accepted' | 'wrong-empty' | 'wrong-source' | 'wrong-citations' | 'wrong-over-limit' | 'wrong-made-up';

export interface PathBehaviourFailure {
  readonly code: PathBehaviourCode;
  /** The case that failed. */
  readonly name: string;
}

const control = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([name, inner]) => [name, canonical(inner)]));
}
const key = (value: unknown): string => JSON.stringify(canonical(value));

async function run(tool: ToolImplementation, args: Readonly<Record<string, unknown>>): Promise<ToolResult | undefined> {
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) return undefined;
  const result = parseToolResult(await tool.run(parsed.data, control()));
  return result.ok ? result.value : undefined;
}

const has = (result: ToolResult | undefined): result is Extract<ToolResult, { status: 'ok' | 'partial' }> => result?.status === 'ok' || result?.status === 'partial';
const isOk = (result: ToolResult | undefined): result is Extract<ToolResult, { status: 'ok' }> => result?.status === 'ok';
const listOf = (result: ToolResult | undefined, field: string): unknown[] | undefined => {
  if (!has(result)) return undefined;
  const list = result.output[field];
  return Array.isArray(list) ? list : undefined;
};
const sameList = (left: readonly unknown[] | undefined, right: readonly unknown[]): boolean => left !== undefined && key(left) === key(right);
const refOf = (entry: unknown): unknown => (typeof entry === 'object' && entry !== null && 'ref' in entry ? entry.ref : undefined);
const graph = pathGraphPaths();
const refs = (path: (typeof graph)[number]) => ({ nodes: path.nodes.map((item) => item.ref), edges: path.edges.map((item) => item.ref) });
const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, index) => from + index);

function nodesAndEdges(paths: readonly (typeof graph)[number][]) {
  const nodes: unknown[] = [];
  const edges: unknown[] = [];
  for (const path of paths) {
    for (const item of path.nodes) if (!nodes.some((seen) => key(seen) === key(item.ref))) nodes.push(item.ref);
    for (const item of path.edges) if (!edges.some((seen) => key(seen) === key(item.ref))) edges.push(item.ref);
  }
  return { nodes, edges };
}

function elementsOf(paths: readonly (typeof graph)[number][]): (ProjectionNode | ProjectionEdge)[] {
  const seen = new Set<string>();
  return paths.flatMap((path) => [...path.nodes, ...path.edges]).filter((item) => {
    const id = key(item.ref);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const readerOf = (paths: readonly (typeof graph)[number][], data: Record<string, unknown>): Reader => ({
  read: () => Promise.resolve({ status: 'ok', elements: elementsOf(paths), coverage: { scope: 'page', retrieved: { quality: 'exact', value: 3, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 }, data }),
});

function sentTo(reader: PathGraphReader, expected: readonly Record<string, unknown>[], pageSize: number): boolean {
  return reader.log.length === expected.length && reader.log.every((request, index) => key(request.parameters) === key(expected[index]) && key(request.limits) === key({ pageSize }));
}

/**
 * Runs the behaviour a replacement of `find_paths` must keep, over a synthetic graph: the known paths with the requests the reader gets and the coverage, the hop and path limits and the labelled partial results, paging with
 * a continuation, the rules a schema cannot state (the same entity twice, two sources), a result with no path, a path the reader made up and another source. It returns each case that failed, none when the tool
 * passes. Run `toolContractFailures` with `PATH_CONTRACT_CASES` as well, for the descriptor and the schemas.
 */
export async function pathBehaviourFailures(fixture: PathBehaviourFixture): Promise<PathBehaviourFailure[]> {
  const failures: PathBehaviourFailure[] = [];
  const fail = (code: PathBehaviourCode, name: string): void => void failures.push({ code, name });
  const ends = { from: PATH_START, to: PATH_END };
  const bounds = (maxHops: number, maxPaths: number) => ({ ...ends, maxHops, maxPaths });
  const start = (pageSize = 30) => {
    const reader = createPathGraphReader();
    const answers: ReadResult[] = [];
    const recording: Reader = { read: async (request, signal) => { const answer = await reader.read(request, signal); answers.push(answer); return answer; } };
    return { reader, answers, tool: fixture.toolFor(recording, { maxPages: 1, pageSize }), pageSize };
  };

  const known = start();
  const all = await run(known.tool, ends);
  const defaults = graph.filter((path) => path.edges.length <= PATHS_DEFAULT_MAX_HOPS).slice(0, PATHS_DEFAULT_MAX_PATHS);
  if (!sentTo(known.reader, [bounds(PATHS_DEFAULT_MAX_HOPS, PATHS_DEFAULT_MAX_PATHS)], known.pageSize)) fail('wrong-request', 'known paths');
  if (!has(all) || !sameList(listOf(all, 'paths'), defaults.map(refs))) fail('wrong-paths', 'known paths');
  const shown = nodesAndEdges(defaults);
  if (!sameList(listOf(all, 'nodes')?.map(refOf), shown.nodes)) fail('wrong-nodes', 'known paths');
  if (!sameList(listOf(all, 'edges')?.map(refOf), shown.edges)) fail('wrong-edges', 'known paths');
  const given = known.answers[0];
  const givenOmitted = given?.status === 'partial' ? given.notRead : [];
  if (all?.status !== 'partial' || givenOmitted.length === 0 || key(all.omitted) !== key(givenOmitted)) fail('wrong-partial', 'longer path out of reach');
  if (!has(all) || given === undefined || !('coverage' in given) || key(all.coverage) !== key(given.coverage)) fail('wrong-coverage', 'known paths');
  const cited = has(all) ? all.citations.map((citation) => (citation.kind === 'element' ? key(citation.ref) : '')) : [];
  if (!sameList(cited, [...shown.nodes, ...shown.edges].map((ref) => key(ref)))) fail('wrong-citations', 'known paths');

  const short = start();
  const twoHops = await run(short.tool, { ...ends, maxHops: 2 });
  if (!sentTo(short.reader, [bounds(2, PATHS_DEFAULT_MAX_PATHS)], short.pageSize)) fail('wrong-request', 'hop limit');
  if (!sameList(listOf(twoHops, 'paths'), graph.slice(0, 6).map(refs))) fail('wrong-limit', 'hop limit');

  const wide = start();
  const eight = await run(wide.tool, { ...ends, maxHops: 8 });
  if (!isOk(eight) || !sameList(listOf(eight, 'paths'), graph.map(refs)) || eight.coverage?.notRetrieved.quality !== 'exact') fail('wrong-limit', 'hop limit eight');

  const limited = start(2);
  const first = await run(limited.tool, { ...ends, maxPaths: 2 });
  const token = has(first) ? first.output['continuation'] : undefined;
  const stop = limited.answers[0];
  if (first?.status !== 'partial' || stop?.status !== 'partial' || key(first.omitted) !== key(stop.notRead) || typeof token !== 'string') fail('wrong-partial', 'path limit');
  if (!has(first) || stop === undefined || !('coverage' in stop) || key(first.coverage) !== key(stop.coverage)) fail('wrong-coverage', 'path limit');
  if (!sentTo(limited.reader, [bounds(PATHS_DEFAULT_MAX_HOPS, 2)], limited.pageSize)) fail('wrong-request', 'path limit');
  if (!sameList(listOf(first, 'paths'), graph.slice(0, 2).map(refs))) fail('wrong-limit', 'path limit');
  if (typeof token === 'string') {
    const next = await run(limited.tool, { ...ends, maxPaths: 2, continuation: token });
    const [one, two] = limited.reader.log;
    if (!sameList(listOf(next, 'paths'), graph.slice(2, 4).map(refs)) || one === undefined || two === undefined || two.continuation !== token || key(two.parameters) !== key(one.parameters)) fail('wrong-paging', 'resume');
  }

  const refused: readonly (readonly [string, Record<string, unknown>])[] = [
    ['the same entity twice', { from: PATH_START, to: PATH_START }],
    ['two sources', { from: PATH_START, to: { ...PATH_END, sourceId: 'other' } }],
  ];
  for (const [name, args] of refused) if (start().tool.schema.safeParse(args).success) fail('semantic-accepted', name);

  const none = await run(start().tool, { from: PATH_END, to: PATH_START });
  const citations = has(none) ? none.citations : [];
  if (!isOk(none) || !sameList(listOf(none, 'nodes'), []) || !sameList(listOf(none, 'edges'), []) || citations.length !== 1 || citations[0]?.kind !== 'coverage' || citations[0].key !== none.output['coverageKey'] || !/^c\d+$/u.test(citations[0].key)) fail('wrong-empty', 'no path');

  const other = await run(start().tool, { from: { ...PATH_START, sourceId: 'other' }, to: { ...PATH_END, sourceId: 'other' } });
  if (other?.status !== 'refused' || other.code !== PATH_WRONG_SOURCE_CODE) fail('wrong-source', 'other source');

  const [first1, second, third, ...rest] = graph;
  const longest = rest[rest.length - 1];
  if (first1 !== undefined && second !== undefined) {
    const forged = { nodes: first1.nodes.map((item) => item.ref), edges: second.edges.map((item) => item.ref) };
    const made = await run(fixture.toolFor(readerOf([first1, second], { paths: [forged, refs(first1)] }), { maxPages: 1, pageSize: 30 }), ends);
    if (!sameList(listOf(made, 'paths'), [refs(first1)])) fail('wrong-made-up', 'a path that does not connect');
  }
  if (first1 !== undefined && second !== undefined && third !== undefined) {
    const many = await run(fixture.toolFor(readerOf([first1, second, third], { paths: [first1, second, third].map(refs) }), { maxPages: 1, pageSize: 30 }), { ...ends, maxPaths: 2 });
    const dropped = [{ code: PATHS_OVER_LIMIT_CODE, count: { quality: 'exact', value: 1, scope: 'page' } }];
    if (many?.status !== 'partial' || !sameList(listOf(many, 'paths'), [first1, second].map(refs)) || key(many.omitted) !== key(dropped)) fail('wrong-over-limit', 'more valid paths than maxPaths');
  }
  if (first1 !== undefined && longest !== undefined) {
    const long = await run(fixture.toolFor(readerOf([first1, longest], { paths: [longest, first1].map(refs) }), { maxPages: 1, pageSize: 30 }), { ...ends, maxHops: 2 });
    if (!sameList(listOf(long, 'paths'), [first1].map(refs))) fail('wrong-limit', 'a path longer than maxHops');
  }
  return failures;
}
