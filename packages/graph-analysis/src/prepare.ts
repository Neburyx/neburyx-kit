import type { ElementRef, EvidenceRef, Projection } from '@neburyx-kit/contracts';
import type { AnalysisInput, PreparedEdge, PreparedNode } from './algorithm.ts';
import { canonicalJson } from './canonical.ts';

const byId = (left: { readonly id: string }, right: { readonly id: string }): number => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

export const elementKey = (ref: ElementRef): string => canonicalJson(ref);
export const evidenceKey = (ref: EvidenceRef): string => canonicalJson(ref);

/** Puts a validated projection in a fixed order, with each node and edge carrying its canonical key. */
export function prepareInput(projection: Projection): AnalysisInput {
  const nodes: PreparedNode[] = projection.nodes.map((node) => ({ ...node, id: elementKey(node.ref) })).sort(byId);
  const edges: PreparedEdge[] = projection.edges
    .map((edge) => ({ ...edge, id: evidenceKey(edge.ref), multiplicity: 'memberCount' in edge ? edge.memberCount : ({ quality: 'exact', value: 1, scope: 'members' } as const) }))
    .sort(byId);
  return { nodes, edges, incompleteLinks: [...projection.incompleteLinks] };
}

/** The canonical keys of every element the input holds: its nodes and the intermediaries of its links. */
export function heldElements(input: AnalysisInput): Set<string> {
  const held = new Set(input.nodes.map((node) => node.id));
  for (const edge of input.edges) if (edge.ref.form === 'via') held.add(elementKey(edge.ref.intermediary));
  for (const link of input.incompleteLinks) held.add(elementKey(link.intermediary));
  return held;
}

/** The keys of every reference the input holds: an edge's, a `via` link's two legs, a derived edge's supporting references and a listed member's. */
export function heldReferences(input: AnalysisInput): Set<string> {
  const held = new Set<string>();
  for (const edge of input.edges) {
    held.add(edge.id);
    if (edge.ref.form === 'via') [edge.ref.firstLeg, edge.ref.secondLeg].forEach((leg) => held.add(evidenceKey(leg)));
    if (edge.ref.form === 'derived') (edge.ref.supporting ?? []).forEach((support) => held.add(evidenceKey(support)));
    if ('members' in edge) (edge.members ?? []).forEach((member) => held.add(evidenceKey(member.ref)));
  }
  return held;
}
