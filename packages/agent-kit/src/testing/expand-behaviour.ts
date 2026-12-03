import { parseToolResult, type Reader, type ToolResult } from '@neburyx-kit/contracts';
import type { AgentControl } from '../offer.ts';
import type { ToolImplementation } from '../tool-set.ts';
import type { MemoryReader } from './memory-reader.ts';
import { GRAPH_HUB, WRONG_SOURCE_CODE, createExpandGraphReader, graphDecoy, graphNeighbour } from './expand-graph.ts';

/** What a fork supplies: its `expand` tool built over the reader the suite gives it, with the host's page limits. */
export interface ExpandBehaviourFixture {
  readonly toolFor: (reader: Reader, limits: { readonly maxPages: number; readonly pageSize: number }) => ToolImplementation;
}

export type ExpandBehaviourCode = 'wrong-neighbours' | 'wrong-edges' | 'wrong-citations' | 'wrong-filter' | 'wrong-coverage' | 'wrong-request' | 'wrong-facets' | 'wrong-one-hop' | 'wrong-paging' | 'semantic-accepted' | 'wrong-empty' | 'wrong-source' | 'wrong-result';

export interface ExpandBehaviourFailure {
  readonly code: ExpandBehaviourCode;
  /** The case that failed. */
  readonly name: string;
}

const control = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, index) => from + index);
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

function listed(result: ToolResult | undefined, field: 'neighbours' | 'edges'): string[] | undefined {
  if (result === undefined || (result.status !== 'ok' && result.status !== 'partial')) return undefined;
  const list = result.output[field];
  return Array.isArray(list) ? list.map((entry) => (typeof entry === 'object' && entry !== null && 'ref' in entry ? key(entry.ref) : '')) : undefined;
}

const isOk = (result: ToolResult | undefined): result is Extract<ToolResult, { status: 'ok' }> => result?.status === 'ok';
const same = (left: readonly string[] | undefined, right: readonly string[]): boolean => left !== undefined && left.length === right.length && left.every((entry, index) => entry === right[index]);
const nodes = (indexes: readonly number[]): string[] => indexes.map((index) => key(graphNeighbour(index).node.ref));
const edges = (indexes: readonly number[]): string[] => indexes.map((index) => key(graphNeighbour(index).edge.ref));
const entity = { entity: GRAPH_HUB };

/**
 * Runs the behaviour a replacement of `expand` must keep, over a synthetic graph: the known answer (with the requests the reader gets, the coverage and the reader's facets), the filters, paging with a continuation, the rules a schema cannot state (duplicate types, impossible
 * dates, a window that ends before it starts), an empty result and a request for another source. It returns each case that failed, none when the tool passes. Run `toolContractFailures` with
 * `EXPAND_CONTRACT_CASES` as well, for the descriptor and the schemas.
 */
export async function expandBehaviourFailures(fixture: ExpandBehaviourFixture): Promise<ExpandBehaviourFailure[]> {
  const failures: ExpandBehaviourFailure[] = [];
  const fail = (code: ExpandBehaviourCode, name: string): void => void failures.push({ code, name });
  const small = (options: { readonly facets?: readonly unknown[] } = {}): ToolImplementation => fixture.toolFor(createExpandGraphReader({ neighbours: 12, pageSize: 30, ...options }), { maxPages: 1, pageSize: 30 });
  const sentTo = (reader: MemoryReader, parameters: readonly Record<string, unknown>[], pageSize: number): boolean =>
    reader.log.length === parameters.length && reader.log.every((request, index) => key(request.parameters) === key(parameters[index]) && key(request.limits) === key({ pageSize }));

  const knownReader = createExpandGraphReader({ neighbours: 12, pageSize: 30 });
  const all = await run(fixture.toolFor(knownReader, { maxPages: 1, pageSize: 30 }), entity);
  if (!sentTo(knownReader, [entity], 30)) fail('wrong-request', 'known answer');
  if (isOk(all) && 'facets' in all.output) fail('wrong-facets', 'made up');
  if (!isOk(all)) fail('wrong-result', 'known answer');
  if (!same(listed(all, 'neighbours'), nodes(range(0, 12)))) fail('wrong-neighbours', 'known answer');
  if (!same(listed(all, 'edges'), edges(range(0, 12)))) fail('wrong-edges', 'known answer');
  const cited = isOk(all) ? all.citations.map((citation) => (citation.kind === 'element' ? key(citation.ref) : '')) : [];
  if (!same(cited, [...nodes(range(0, 12)), ...edges(range(0, 12))])) fail('wrong-citations', 'known answer');
  const expectedCoverage = { scope: 'page', retrieved: { quality: 'exact', value: 12, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
  if (!isOk(all) || key(all.coverage) !== key(expectedCoverage)) fail('wrong-coverage', 'known answer');

  const behind = await run(small(), { entity: { ...GRAPH_HUB, entityType: 'alpha', stableId: 'n3' } });
  if (!same(listed(behind, 'neighbours'), [key(GRAPH_HUB), key(graphDecoy(3).node.ref)]) || !same(listed(behind, 'edges'), [key(graphNeighbour(3).edge.ref), key(graphDecoy(3).edge.ref)])) fail('wrong-one-hop', 'one hop from a neighbour');
  if (listed(all, 'neighbours')?.some((ref) => ref.includes('"gamma"')) === true) fail('wrong-one-hop', 'two-hop node returned');

  const filters: readonly (readonly [string, Record<string, unknown>, readonly number[]])[] = [
    ['neighbour type', { neighbourTypes: ['alpha'] }, range(0, 12).filter((index) => index % 2 === 0)],
    ['relationship type', { relationshipTypes: ['rel-b'] }, range(0, 12).filter((index) => index % 2 === 1)],
    ['direction', { direction: 'in' }, range(0, 12).filter((index) => index % 2 === 1)],
    ['window', { from: '2026-01-03T00:00:00Z', to: '2026-01-05T00:00:00Z' }, [2, 3, 4]],
  ];
  for (const [name, filter, expected] of filters) {
    const reader = createExpandGraphReader({ neighbours: 12, pageSize: 30 });
    const result = await run(fixture.toolFor(reader, { maxPages: 1, pageSize: 30 }), { ...entity, ...filter });
    if (!sentTo(reader, [{ ...entity, ...filter }], 30)) fail('wrong-request', name);
    if (!isOk(result) || !same(listed(result, 'neighbours'), nodes(expected)) || !same(listed(result, 'edges'), edges(expected))) fail('wrong-filter', name);
  }

  const pagedReader = createExpandGraphReader({ neighbours: 30, pageSize: 5 });
  const paged = fixture.toolFor(pagedReader, { maxPages: 2, pageSize: 5 });
  const first = await run(paged, entity);
  const token = first !== undefined && (first.status === 'ok' || first.status === 'partial') ? first.output['continuation'] : undefined;
  if (!isOk(first) || !same(listed(first, 'neighbours'), nodes(range(0, 10))) || !same(listed(first, 'edges'), edges(range(0, 10))) || typeof token !== 'string') fail('wrong-paging', 'first slice');
  else {
    if (!sentTo(pagedReader, [entity, entity], 5)) fail('wrong-request', 'first slice');
    const pagedCoverage = { scope: 'page', retrieved: { quality: 'exact', value: 10, scope: 'page' }, notRetrieved: { quality: 'lowerBound', value: 20, scope: 'not-retrieved' }, uncounted: 0 };
    if (key(first.coverage) !== key(pagedCoverage)) fail('wrong-coverage', 'first slice');
    const next = await run(paged, { ...entity, continuation: token });
    if (!isOk(next) || !same(listed(next, 'neighbours'), nodes(range(10, 20))) || !same(listed(next, 'edges'), edges(range(10, 20)))) fail('wrong-paging', 'resume');
  }

  const refused: readonly (readonly [string, Record<string, unknown>])[] = [
    ['duplicate neighbour type', { neighbourTypes: ['alpha', 'alpha'] }],
    ['duplicate relationship type', { relationshipTypes: ['rel-a', 'rel-a'] }],
    ['impossible date', { from: '2026-02-30T00:00:00Z' }],
    ['reversed window', { from: '2026-01-05T00:00:00Z', to: '2026-01-04T00:00:00Z' }],
  ];
  for (const [name, args] of refused) if (small().schema.safeParse({ ...entity, ...args }).success) fail('semantic-accepted', name);

  const none = await run(small(), { ...entity, neighbourTypes: ['gamma'] });
  const emptyCitations = none !== undefined && (none.status === 'ok' || none.status === 'partial') ? none.citations : [];
  if (!isOk(none) || !same(listed(none, 'neighbours'), []) || !same(listed(none, 'edges'), []) || emptyCitations.length !== 1 || emptyCitations[0]?.kind !== 'coverage' || emptyCitations[0].key !== none.output['coverageKey'] || !/^c\d+$/u.test(emptyCitations[0].key)) fail('wrong-empty', 'no match');

  const good = [{ by: 'entityType', value: 'alpha', count: { quality: 'exact', value: 6, scope: 'page' } }, { by: 'relationshipType', value: 'rel-b', count: { quality: 'unknown', scope: 'page' } }];
  const withFacets = await run(small({ facets: [good[0], { by: 'color', value: 'x', count: { quality: 'exact', value: 1, scope: 'page' } }, good[1], { by: 'entityType', value: 'beta', count: { quality: 'unknown', value: 4, scope: 'page' } }] }), entity);
  if (!isOk(withFacets) || key(withFacets.output['facets']) !== key(good)) fail('wrong-facets', 'reader facets');

  const other = await run(small(), { entity: { ...GRAPH_HUB, sourceId: 'other' } });
  if (other?.status !== 'refused' || other.code !== WRONG_SOURCE_CODE) fail('wrong-source', 'other source');
  return failures;
}
