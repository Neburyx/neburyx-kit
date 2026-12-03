import type { JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmOutput, CooperativeAlgorithm } from './algorithm.ts';
import { at, centralGraph, evidenceOf, published, rankingFinding, type CentralGraph } from './centrality-graph.ts';
import { createWork, type Work } from './centrality-work.ts';

const refused: AlgorithmOutput = { findings: [], usable: false, notDone: [{ code: 'limit-steps' }] };

const PAGERANK_DEFAULTS = { damping: 0.85, maxIterations: 100, tolerance: 1e-9 } as const;

interface Weighted {
  readonly from: Int32Array;
  readonly to: Int32Array;
  readonly weight: Float64Array;
  readonly outWeight: Float64Array;
}

/** The arcs with their weights: an edge gives an arc for each way it runs, and the edges that give the same arc add their weights. Null when a batch could not be charged. */
async function weightedArcs(graph: CentralGraph, directed: boolean, work: Work): Promise<Weighted | null> {
  const size = graph.size;
  const keys: number[] = [];
  const read = await work.batches(graph.edges.length, (from, to) => {
    for (const item of graph.edges.slice(from, to)) {
      keys.push(item.from * size + item.to);
      if (!directed || !item.directed) keys.push(item.to * size + item.from);
    }
  });
  if (!read) return null;
  const sorted = await work.sorted(keys, (left, right) => left - right);
  if (sorted === null) return null;
  const arcKeys: number[] = [];
  const counts: number[] = [];
  const merged = await work.batches(sorted.length, (from, to) => {
    for (let index = from; index < to; index += 1) {
      const key = sorted[index] ?? 0;
      if (index > 0 && key === sorted[index - 1]) counts[counts.length - 1] = (counts[counts.length - 1] ?? 0) + 1;
      else {
        arcKeys.push(key);
        counts.push(1);
      }
    }
  });
  if (!merged) return null;
  const arcs: Weighted = { from: new Int32Array(arcKeys.length), to: new Int32Array(arcKeys.length), weight: new Float64Array(arcKeys.length), outWeight: new Float64Array(size) };
  const filled = await work.batches(arcKeys.length, (from, to) => {
    for (let index = from; index < to; index += 1) {
      const key = arcKeys[index] ?? 0;
      const source = Math.floor(key / size);
      arcs.from[index] = source;
      arcs.to[index] = key % size;
      arcs.weight[index] = counts[index] ?? 0;
      arcs.outWeight[source] = at(arcs.outWeight, source) + (counts[index] ?? 0);
    }
  });
  return filled ? arcs : null;
}

interface Outcome {
  readonly scores: Float64Array;
  readonly converged: boolean;
  readonly iterations: number;
}

/** Power iteration from a uniform start. Null when a batch could not be charged. */
async function iterate(size: number, arcs: Weighted, damping: number, maxIterations: number, tolerance: number, work: Work): Promise<Outcome | null> {
  let scores = new Float64Array(size).fill(1 / size);
  let next = new Float64Array(size);
  let iterations = 0;
  let converged = false;
  while (iterations < maxIterations && !converged) {
    let dangling = 0;
    const gathered = await work.batches(size, (from, to) => {
      for (let node = from; node < to; node += 1) if (at(arcs.outWeight, node) === 0) dangling += at(scores, node);
    });
    if (!gathered) return null;
    const base = (1 - damping) / size + (damping * dangling) / size;
    const seeded = await work.batches(size, (from, to) => next.fill(base, from, to));
    if (!seeded) return null;
    const spread = await work.batches(arcs.from.length, (from, to) => {
      for (let arc = from; arc < to; arc += 1) {
        const source = at(arcs.from, arc);
        const target = at(arcs.to, arc);
        next[target] = at(next, target) + (damping * at(scores, source) * at(arcs.weight, arc)) / at(arcs.outWeight, source);
      }
    });
    if (!spread) return null;
    let change = 0;
    const compared = await work.batches(size, (from, to) => {
      for (let node = from; node < to; node += 1) change = Math.max(change, Math.abs(at(next, node) - at(scores, node)));
    });
    if (!compared) return null;
    [scores, next] = [next, scores];
    iterations += 1;
    converged = change < tolerance;
  }
  return { scores, converged, iterations };
}

interface Row {
  readonly id: string;
  readonly node: JsonObject;
  readonly score: number;
}

const number = (value: unknown, fallback: number): number => (typeof value === 'number' ? value : fallback);

/**
 * The PageRank of every node by power iteration from a uniform start: each node keeps the share `1 - damping` spread over all nodes and receives `damping` times the share
 * of every node that points at it, divided by that node's outgoing weight; the score of a node with no outgoing arc is spread evenly over all nodes. The run stops when the
 * largest change in an iteration is below `tolerance`, or after `maxIterations`, and then says it did not converge. One finding holds the whole ranking and cites every counted edge.
 */
export const pagerank: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'pagerank',
  version: '1.0.0',
  settingsSchema: {
    type: 'object',
    properties: {
      damping: { type: 'number', minimum: 0.01, maximum: 0.99 },
      maxIterations: { type: 'integer', minimum: 1, maximum: 1000 },
      tolerance: { type: 'number', minimum: 1e-15, maximum: 1e-3 },
      directed: { type: 'boolean' },
      top: { type: 'integer', minimum: 1 },
    },
    additionalProperties: false,
  },
  run: async (input, settings, context) => {
    const work = createWork(context);
    const damping = number(settings['damping'], PAGERANK_DEFAULTS.damping);
    const maxIterations = number(settings['maxIterations'], PAGERANK_DEFAULTS.maxIterations);
    const tolerance = number(settings['tolerance'], PAGERANK_DEFAULTS.tolerance);
    const directed = settings['directed'] !== false;
    const top = typeof settings['top'] === 'number' ? settings['top'] : undefined;
    const graph = await centralGraph(input, work);
    if (graph === null) return refused;
    if (graph.edges.length === 0) {
      await work.finish();
      return { findings: [] };
    }
    const arcs = await weightedArcs(graph, directed, work);
    if (arcs === null) return refused;
    const outcome = await iterate(graph.size, arcs, damping, maxIterations, tolerance, work);
    if (outcome === null) return refused;
    const rows: Row[] = [];
    const listed = await work.batches(graph.size, (from, to) => {
      for (let index = from; index < to; index += 1) {
        const node = input.nodes[index];
        if (node !== undefined) rows.push({ id: node.id, node: node.ref, score: published(at(outcome.scores, index)) });
      }
    });
    if (!listed) return refused;
    const ordered = await work.sorted(rows, (left, right) => right.score - left.score || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    if (ordered === null) return refused;
    const ranking = (top === undefined ? ordered : ordered.slice(0, top)).map((row, index) => ({ node: row.node, rank: index + 1, score: row.score }));
    const evidence = await evidenceOf(graph.edges, work);
    if (evidence === null) return refused;
    await work.finish();
    const payload: JsonObject = { measure: 'pagerank', directed, damping, maxIterations, tolerance, converged: outcome.converged, iterations: outcome.iterations, ranking };
    return { findings: [rankingFinding(payload, evidence, graph.size, ranking.length)] };
  },
};
