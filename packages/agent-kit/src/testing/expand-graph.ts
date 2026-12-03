import type { CountLabel, Coverage, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';
import { compareDateTimes } from '@neburyx-kit/contracts';
import { EXPAND_OPERATION_NAME } from '../expand-tool.ts';
import { createMemoryReader, type MemoryPage, type MemoryReader } from './memory-reader.ts';

export const GRAPH_SOURCE = 'fixture';
export const GRAPH_HUB = { sourceId: GRAPH_SOURCE, entityType: 'thing', stableId: 'hub' } as const;
export const WRONG_SOURCE_CODE = 'wrong-source';

export interface ExpandGraphOptions {
  /** How many neighbours of the hub (at least 1); neighbour `i` has the type `alpha` for even `i` and `beta` for odd, the relationship type `rel-a` or `rel-b` likewise, and is observed on day `i % 28 + 1` of 2026-01. */
  readonly neighbours: number;
  /** How many neighbours one page holds. */
  readonly pageSize: number;
  /** Facets the first page carries in `data`, as the reader's own values; none by default. */
  readonly facets?: readonly unknown[];
}

const GRAPH_HUB_NODE: ProjectionNode = { ref: GRAPH_HUB, values: [] };
const day = (index: number): string => `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`;
const exactOf = (value: number, scope: string): CountLabel => ({ quality: 'exact', value, scope });

/** The neighbour entity of the hub at `index`, and the edge between them; edges point from the hub for even `index` and into it for odd. */
export function graphNeighbour(index: number): { readonly node: ProjectionNode; readonly edge: ProjectionEdge; readonly type: string; readonly relationshipType: string; readonly observedAt: string; readonly out: boolean } {
  const type = index % 2 === 0 ? 'alpha' : 'beta';
  const relationshipType = index % 2 === 0 ? 'rel-a' : 'rel-b';
  const ref = { sourceId: GRAPH_SOURCE, entityType: type, stableId: `n${index}` };
  const out = index % 2 === 0;
  const observedAt = day(index % 28);
  const edge: ProjectionEdge = { ref: { form: 'stored', sourceId: GRAPH_SOURCE, type: relationshipType, from: out ? 'thing' : type, to: out ? type : 'thing', stableId: `e${index}` }, from: out ? GRAPH_HUB : ref, to: out ? ref : GRAPH_HUB, direction: 'directed', observedAt };
  return { node: { ref, values: [] }, edge, type, relationshipType, observedAt, out };
}

/** The two-hop node behind neighbour `index`, and its edge from that neighbour: reached only by expanding the neighbour, never from the hub. */
export function graphDecoy(index: number): { readonly node: ProjectionNode; readonly edge: ProjectionEdge } {
  const from = graphNeighbour(index).node.ref;
  const ref = { sourceId: GRAPH_SOURCE, entityType: 'gamma', stableId: `h${index}` };
  const edge: ProjectionEdge = { ref: { form: 'stored', sourceId: GRAPH_SOURCE, type: 'rel-c', from: from.entityType, to: 'gamma', stableId: `x${index}` }, from, to: ref, direction: 'directed', observedAt: day(index % 28) };
  return { node: { ref, values: [] }, edge };
}

function matches(parameters: Readonly<Record<string, unknown>>, index: number): boolean {
  const one = graphNeighbour(index);
  const { neighbourTypes, relationshipTypes, direction, from, to } = parameters;
  if (Array.isArray(neighbourTypes) && !neighbourTypes.includes(one.type)) return false;
  if (Array.isArray(relationshipTypes) && !relationshipTypes.includes(one.relationshipType)) return false;
  if (direction === 'out' && !one.out) return false;
  if (direction === 'in' && one.out) return false;
  if (typeof from === 'string' && compareDateTimes(one.observedAt, from) < 0) return false;
  if (typeof to === 'string' && compareDateTimes(one.observedAt, to) > 0) return false;
  return true;
}

/** The coverage of page `page` of `pages`: `here` retrieved exactly, and the `after` neighbours still to come a lower bound until the last page, which has none left. */
function coverageOf(page: number, pages: number, here: number, after: number): Coverage {
  const last = page === pages - 1;
  return { scope: 'page', retrieved: exactOf(here, 'page'), notRetrieved: last ? exactOf(0, 'not-retrieved') : { quality: 'lowerBound', value: after, scope: 'not-retrieved' }, uncounted: 0 };
}

/**
 * A synthetic graph around one hub and a reader that serves its `expand_neighbours` operation: the neighbours that match the filters (type, relationship type, direction, and an inclusive window on `observedAt`) in pages of `pageSize`,
 * each neighbour followed by its edge. Neighbours have neighbours of their own that are two hops away and never returned. A request for another source is refused.
 */
export function createExpandGraphReader(options: ExpandGraphOptions): MemoryReader {
  return createMemoryReader({
    [EXPAND_OPERATION_NAME]: (parameters) => {
      const entity = parameters['entity'];
      if (typeof entity !== 'object' || entity === null || !('sourceId' in entity) || entity.sourceId !== GRAPH_SOURCE || !('stableId' in entity)) return { status: 'refused', code: WRONG_SOURCE_CODE };
      const index = typeof entity.stableId === 'string' && /^n\d+$/u.test(entity.stableId) ? Number(entity.stableId.slice(1)) : undefined;
      if (index !== undefined) {
        const own = graphNeighbour(index);
        const behind = graphDecoy(index);
        return { pages: [{ elements: [GRAPH_HUB_NODE, own.edge, behind.node, behind.edge], coverage: coverageOf(0, 1, 2, 0) }] };
      }
      const hits = entity.stableId === GRAPH_HUB.stableId ? Array.from({ length: options.neighbours }, (_, at) => at).filter((at) => matches(parameters, at)) : [];
      const pageCount = Math.max(1, Math.ceil(hits.length / options.pageSize));
      const pages: MemoryPage[] = Array.from({ length: pageCount }, (_, page) => {
        const slice = hits.slice(page * options.pageSize, (page + 1) * options.pageSize);
        const after = hits.length - (page + 1) * options.pageSize;
        const elements = slice.flatMap((at) => [graphNeighbour(at).node, graphNeighbour(at).edge]);
        return { elements, coverage: coverageOf(page, pageCount, slice.length, Math.max(0, after)), ...(page === 0 && options.facets !== undefined ? { data: { facets: options.facets } } : {}) };
      });
      return { pages };
    },
  });
}
