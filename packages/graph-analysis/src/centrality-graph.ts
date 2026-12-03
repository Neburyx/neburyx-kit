import type { CountLabel, EvidenceRef, Finding, JsonObject } from '@neburyx-kit/contracts';
import type { AnalysisInput, PreparedEdge } from './algorithm.ts';
import type { Work } from './centrality-work.ts';
import { elementKey } from './prepare.ts';

/** A projection edge between two different nodes, by the position of its ends in the node list. */
export interface CentralEdge {
  readonly edge: PreparedEdge;
  readonly from: number;
  readonly to: number;
  readonly directed: boolean;
}

/** The edges that count: every edge whose two ends are different nodes, in the input's order. A self-loop is left out. */
export interface CentralGraph {
  readonly size: number;
  readonly edges: readonly CentralEdge[];
}

/** Reads the input into positions and counted edges. One unit is charged for each node and each edge; null when a batch could not be charged. */
export async function centralGraph(input: AnalysisInput, work: Work): Promise<CentralGraph | null> {
  const position = new Map<string, number>();
  const placed = await work.batches(input.nodes.length, (from, to) => {
    for (let index = from; index < to; index += 1) position.set(input.nodes[index]?.id ?? '', index);
  });
  if (!placed) return null;
  const edges: CentralEdge[] = [];
  const scanned = await work.batches(input.edges.length, (from, to) => {
    for (const edge of input.edges.slice(from, to)) {
      const start = position.get(elementKey(edge.from));
      const end = position.get(elementKey(edge.to));
      if (start !== undefined && end !== undefined && start !== end) edges.push({ edge, from: start, to: end, directed: edge.direction === 'directed' });
    }
  });
  return scanned ? { size: input.nodes.length, edges } : null;
}

export const exactInput = (value: number): CountLabel => ({ quality: 'exact', value, scope: 'input' });

/** The references of the counted edges, listed once each in batches. Null when a batch could not be charged. */
export async function evidenceOf(edges: readonly CentralEdge[], work: Work): Promise<EvidenceRef[] | null> {
  const evidence: EvidenceRef[] = [];
  const listed = await work.batches(edges.length, (from, to) => {
    for (const item of edges.slice(from, to)) evidence.push(item.edge.ref);
  });
  return listed ? evidence : null;
}

/** The one ranking finding of a run, citing every counted edge. */
export function rankingFinding(payload: JsonObject, evidence: EvidenceRef[], nodes: number, ranked: number): Finding {
  return {
    payload,
    evidence,
    counts: [
      { name: 'nodes', count: exactInput(nodes) },
      { name: 'edges', count: exactInput(evidence.length) },
      { name: 'ranked', count: exactInput(ranked) },
    ],
  };
}

/** A whole number from a typed array; every index a caller reads is inside the array it made. */
export const at = (list: ArrayLike<number>, index: number): number => list[index] ?? 0;

/** The score as it is published: a number rounded to 12 decimal places. */
export const published = (value: number): number => Number(value.toFixed(12));
