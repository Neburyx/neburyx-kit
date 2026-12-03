import type { Coverage, ElementRef, Projection, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';

export const TEST_SOURCE = 'analysis-source';
export const TEST_NODE_TYPE = 'node-kind';
export const TEST_EDGE_TYPE = 'link-kind';

export const elementRef = (stableId: string): ElementRef => ({ sourceId: TEST_SOURCE, entityType: TEST_NODE_TYPE, stableId });

export const node = (stableId: string, values: ProjectionNode['values'] = []): ProjectionNode => ({ ref: elementRef(stableId), role: 'actor', values });

type EdgeExtras = Partial<Pick<ProjectionEdge, 'direction' | 'role' | 'observedAt' | 'validFrom' | 'validTo' | 'amount' | 'values'>>;

/** A stored edge between two nodes named by stable ID, with the stable ID of the edge itself. */
export function storedEdge(stableId: string, from: string, to: string, extra: EdgeExtras = {}): ProjectionEdge {
  return { ref: { form: 'stored', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId }, from: elementRef(from), to: elementRef(to), direction: 'directed', ...extra };
}

export function exactCoverage(retrieved: number, scope: Coverage['scope'] = 'input'): Coverage {
  return { scope, retrieved: { quality: 'exact', value: retrieved, scope }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
}

export function buildProjection(parts: { readonly nodes: readonly ProjectionNode[]; readonly edges?: readonly ProjectionEdge[]; readonly coverage?: Coverage; readonly incompleteLinks?: Projection['incompleteLinks'] }): Projection {
  const edges = parts.edges ?? [];
  return { coverage: parts.coverage ?? exactCoverage(edges.length), nodes: [...parts.nodes], edges: [...edges], incompleteLinks: [...(parts.incompleteLinks ?? [])] };
}
