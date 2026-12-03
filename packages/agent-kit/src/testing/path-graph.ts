import { parseReadRequest, type CountLabel, type Coverage, type ProjectionEdge, type ProjectionNode, type ReadRequest, type ReadResult, type Reader } from '@neburyx-kit/contracts';
import { PATHS_OPERATION_NAME } from '../path-tool.ts';

export const PATH_SOURCE = 'fixture';
export const PATH_START = { sourceId: PATH_SOURCE, entityType: 'thing', stableId: 'a' } as const;
export const PATH_END = { sourceId: PATH_SOURCE, entityType: 'thing', stableId: 'z' } as const;
export const PATH_WRONG_SOURCE_CODE = 'wrong-source';
export const PATH_INVALID_CONTINUATION_CODE = 'invalid-continuation';

export interface PathGraphReader extends Reader {
  /** The requests served, in order. */
  readonly log: readonly ReadRequest[];
}

interface GraphPath {
  readonly nodes: readonly ProjectionNode[];
  readonly edges: readonly ProjectionEdge[];
}

const node = (stableId: string): ProjectionNode => ({ ref: { sourceId: PATH_SOURCE, entityType: 'thing', stableId }, values: [] });
const edgeBetween = (id: string, from: ProjectionNode, to: ProjectionNode, reversed = false): ProjectionEdge => ({
  ref: { form: 'stored', sourceId: PATH_SOURCE, type: 'link', from: 'thing', to: 'thing', stableId: id },
  from: reversed ? to.ref : from.ref,
  to: reversed ? from.ref : to.ref,
  direction: 'directed',
});

/**
 * The paths of the synthetic graph from `a` to `z`, shortest first: six of two edges through `m1` to `m6` (the edge of `m6` points toward `a`), one of three edges through `p` and `q`, and one of five edges through
 * `r1` to `r4`. They share only their ends. A node `x` hangs off `a` and is on no path.
 */
export function pathGraphPaths(): GraphPath[] {
  const a = node('a');
  const z = node('z');
  const through = (ids: readonly string[], prefix: string, reverseFirst = false): GraphPath => {
    const middle = ids.map(node);
    const chain = [a, ...middle, z];
    return { nodes: chain, edges: chain.slice(1).map((to, index) => edgeBetween(`${prefix}${index}`, chain[index] ?? a, to, reverseFirst && index === 0)) };
  };
  return [
    ...[1, 2, 3, 4, 5, 6].map((index) => through([`m${index}`], `e${index}-`, index === 6)),
    through(['p', 'q'], 'f-'),
    through(['r1', 'r2', 'r3', 'r4'], 'g-'),
  ];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
const exact = (value: number, scope: string): CountLabel => ({ quality: 'exact', value, scope });
const unique = <T>(items: readonly T[], id: (item: T) => unknown): T[] => items.filter((item, index) => items.findIndex((other) => same(id(other), id(item))) === index);

/**
 * A reader over the synthetic graph that serves the `find_paths_between` operation: the paths from `a` to `z` within `maxHops` edges, `maxPaths` to a request, shortest first, with `data.paths`, the nodes and edges of
 * those paths, and a continuation for the rest. A request that stopped at the path limit is `partial` with `limit-paths` and a `lowerBound` count of the paths left (a number of paths, not of relationships), one that left out a longer path is `partial` with
 * `limit-path-length` and an `unknown` count; when both apply, a page reports `limit-paths` and the last page `limit-path-length`. Another pair gives no path, another source is refused, and a continuation not issued for the same parameters is refused.
 */
export function createPathGraphReader(): PathGraphReader {
  const log: ReadRequest[] = [];
  const issued = new Map<string, { readonly parameters: string; readonly start: number }>();
  return {
    log,
    read(request, signal): Promise<ReadResult> {
      if (signal.aborted) return Promise.reject(new Error('the read was aborted'));
      const parsed = parseReadRequest(request);
      if (!parsed.ok || parsed.value.operation !== PATHS_OPERATION_NAME) return Promise.resolve({ status: 'refused', code: 'invalid-request' });
      log.push(parsed.value);
      const { from, to, maxHops, maxPaths } = parsed.value.parameters;
      if (!isRecord(from) || !isRecord(to) || from['sourceId'] !== PATH_SOURCE || to['sourceId'] !== PATH_SOURCE) return Promise.resolve({ status: 'refused', code: PATH_WRONG_SOURCE_CODE });
      const everything = same(from, PATH_START) && same(to, PATH_END) && typeof maxHops === 'number' && typeof maxPaths === 'number' ? pathGraphPaths() : [];
      const within = everything.filter((path) => path.edges.length <= (typeof maxHops === 'number' ? maxHops : 0));
      const longer = everything.length - within.length;
      const token = parsed.value.continuation;
      const parameters = JSON.stringify(parsed.value.parameters);
      const resumed = token === undefined ? undefined : issued.get(token);
      if (token !== undefined && (resumed === undefined || resumed.parameters !== parameters)) return Promise.resolve({ status: 'refused', code: PATH_INVALID_CONTINUATION_CODE });
      const start = resumed?.start ?? 0;
      const slice = within.slice(start, start + (typeof maxPaths === 'number' ? maxPaths : 0));
      const rest = within.length - start - slice.length;
      const next = rest > 0 ? `path-${issued.size + 1}` : undefined;
      if (next !== undefined) issued.set(next, { parameters, start: start + slice.length });
      const elements = [...unique(slice.flatMap((path) => path.nodes), (item) => item.ref), ...unique(slice.flatMap((path) => path.edges), (item) => item.ref)];
      const remaining = within.slice(start + slice.length).reduce((total, path) => total + path.edges.length, 0);
      const stopped = rest > 0 || longer > 0;
      const coverage: Coverage = {
        scope: 'page',
        retrieved: exact(slice.reduce((total, path) => total + path.edges.length, 0), 'page'),
        notRetrieved: rest > 0 ? { quality: 'lowerBound', value: remaining, scope: 'not-retrieved' } : longer > 0 ? { quality: 'unknown', scope: 'not-retrieved' } : exact(0, 'not-retrieved'),
        uncounted: 0,
      };
      const data = { paths: slice.map((path) => ({ nodes: path.nodes.map((item) => item.ref), edges: path.edges.map((item) => item.ref) })) };
      const page = { elements, coverage, data, ...(next === undefined ? {} : { continuation: next }) };
      if (!stopped) return Promise.resolve({ status: 'ok', ...page });
      const notRead = rest > 0 ? [{ code: 'limit-paths', count: { quality: 'lowerBound', value: rest, scope: 'not-retrieved' } satisfies CountLabel }] : [{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'not-retrieved' } satisfies CountLabel }];
      return Promise.resolve({ status: 'partial', ...page, notRead });
    },
  };
}
