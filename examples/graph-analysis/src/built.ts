import type { ElementRef, Projection, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';

const SOURCE = 'example-source';
const NODE_TYPE = 'node-kind';
const EDGE_TYPE = 'link-kind';

export const ref = (id: string): ElementRef => ({ sourceId: SOURCE, entityType: NODE_TYPE, stableId: id });

export const nodeOf = (id: string): ProjectionNode => ({ ref: ref(id), values: [] });

interface EdgeExtras {
  readonly observedAt?: string;
  readonly amount?: { readonly value: string; readonly unit: string };
}

/** A stored directed edge between two nodes named by ID, with the ID of the edge itself. */
export const edgeOf = (id: string, from: string, to: string, extras: EdgeExtras = {}): ProjectionEdge => ({
  ref: { form: 'stored', sourceId: SOURCE, type: EDGE_TYPE, from: NODE_TYPE, to: NODE_TYPE, stableId: id },
  from: ref(from),
  to: ref(to),
  direction: 'directed',
  ...extras,
});

/** A projection of the nodes and edges given, whole: every edge was read, so the input coverage is exact and nothing lies beyond it. */
export function projectionOf(nodeIds: readonly string[], edges: readonly ProjectionEdge[]): Projection {
  return {
    coverage: { scope: 'input', retrieved: { quality: 'exact', value: edges.length, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 },
    nodes: nodeIds.map(nodeOf),
    edges: [...edges],
    incompleteLinks: [],
  };
}
