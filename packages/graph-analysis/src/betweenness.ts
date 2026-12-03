import type { JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmOutput, CooperativeAlgorithm } from './algorithm.ts';
import { at, centralGraph, evidenceOf, published, rankingFinding, type CentralGraph } from './centrality-graph.ts';
import { createWork, type Work } from './centrality-work.ts';

const refused: AlgorithmOutput = { findings: [], usable: false, notDone: [{ code: 'limit-steps' }] };

interface Arcs {
  readonly outStart: Int32Array;
  readonly outTo: Int32Array;
  readonly inStart: Int32Array;
  readonly inFrom: Int32Array;
}

/** The arcs of the graph without repeats, as two compressed lists: the arcs out of each node and the arcs into each node. Null when a batch could not be charged. */
async function arcsOf(graph: CentralGraph, directed: boolean, work: Work): Promise<Arcs | null> {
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
  const unique: number[] = [];
  const merged = await work.batches(sorted.length, (from, to) => {
    for (let index = from; index < to; index += 1) {
      const key = sorted[index] ?? 0;
      if (index === 0 || key !== sorted[index - 1]) unique.push(key);
    }
  });
  if (!merged) return null;
  const outStart = new Int32Array(size + 1);
  const inStart = new Int32Array(size + 1);
  const outTo = new Int32Array(unique.length);
  const inFrom = new Int32Array(unique.length);
  const filled = await work.batches(unique.length, (from, to) => {
    for (let index = from; index < to; index += 1) {
      const key = unique[index] ?? 0;
      const start = Math.floor(key / size);
      outStart[start + 1] = at(outStart, start + 1) + 1;
      inStart[(key % size) + 1] = at(inStart, (key % size) + 1) + 1;
      outTo[index] = key % size;
    }
  });
  if (!filled) return null;
  const next = new Int32Array(size + 1);
  const summed = await work.batches(size, (from, to) => {
    for (let node = from; node < to; node += 1) {
      outStart[node + 1] = at(outStart, node + 1) + at(outStart, node);
      inStart[node + 1] = at(inStart, node + 1) + at(inStart, node);
      next[node] = at(inStart, node);
    }
  });
  if (!summed) return null;
  const placed = await work.batches(unique.length, (from, to) => {
    for (let index = from; index < to; index += 1) {
      const key = unique[index] ?? 0;
      const target = key % size;
      inFrom[at(next, target)] = Math.floor(key / size);
      next[target] = at(next, target) + 1;
    }
  });
  return placed ? { outStart, outTo, inStart, inFrom } : null;
}

/** Runs the search from every node and adds each node's share of the shortest paths between the others. Null when a batch could not be charged. */
async function dependencies(size: number, arcs: Arcs, work: Work): Promise<Float64Array | null> {
  const between = new Float64Array(size);
  const dist = new Int32Array(size);
  const mantissa = new Float64Array(size);
  const exponent = new Float64Array(size);
  const delta = new Float64Array(size);
  const queue = new Int32Array(size);
  for (let source = 0; source < size; source += 1) {
    const reset = await work.batches(size, (from, to) => {
      dist.fill(-1, from, to);
      mantissa.fill(0, from, to);
      exponent.fill(0, from, to);
      delta.fill(0, from, to);
    });
    if (!reset) return null;
    dist[source] = 0;
    mantissa[source] = 1;
    let head = 0;
    let tail = 0;
    queue[tail] = source;
    tail += 1;
    while (head < tail) {
      const v = at(queue, head);
      head += 1;
      if (!work.charge(1)) return null;
      if (work.due()) await work.pause();
      for (let arc = at(arcs.outStart, v); arc < at(arcs.outStart, v + 1); arc += 1) {
        if (!work.charge(1)) return null;
        if (work.due()) await work.pause();
        const w = at(arcs.outTo, arc);
        if (at(dist, w) < 0) {
          dist[w] = at(dist, v) + 1;
          queue[tail] = w;
          tail += 1;
        }
        if (at(dist, w) === at(dist, v) + 1) {
          const mv = at(mantissa, v);
          const ev = at(exponent, v);
          const mw = at(mantissa, w);
          const ew = at(exponent, w);
          if (mw === 0) {
            mantissa[w] = mv;
            exponent[w] = ev;
          } else {
            const sum = ev >= ew ? mv + mw * 2 ** (ew - ev) : mw + mv * 2 ** (ev - ew);
            const high = Math.max(ev, ew);
            mantissa[w] = sum >= 2 ? sum / 2 : sum;
            exponent[w] = sum >= 2 ? high + 1 : high;
          }
        }
      }
    }
    for (let index = tail - 1; index >= 0; index -= 1) {
      const w = at(queue, index);
      if (!work.charge(1)) return null;
      if (work.due()) await work.pause();
      for (let arc = at(arcs.inStart, w); arc < at(arcs.inStart, w + 1); arc += 1) {
        if (!work.charge(1)) return null;
        if (work.due()) await work.pause();
        const v = at(arcs.inFrom, arc);
        if (at(dist, v) === at(dist, w) - 1) {
          const share = (at(mantissa, v) / at(mantissa, w)) * 2 ** (at(exponent, v) - at(exponent, w));
          delta[v] = at(delta, v) + share * (1 + at(delta, w));
        }
      }
      if (w !== source) between[w] = at(between, w) + at(delta, w);
    }
  }
  return between;
}

interface Row {
  readonly id: string;
  readonly node: JsonObject;
  readonly score: number;
}

/**
 * The betweenness of every node: the share of the shortest paths between the other nodes that pass through it, over every ordered pair for arcs and every unordered pair
 * for an undirected graph. Repeated arcs count once. A path count is kept as a mantissa and an exponent, so a graph with more shortest paths than a double can hold still
 * gives a finite score. One finding holds the whole ranking and cites every counted edge.
 */
export const betweennessCentrality: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'betweenness_centrality',
  version: '1.0.0',
  settingsSchema: {
    type: 'object',
    properties: { directed: { type: 'boolean' }, normalized: { type: 'boolean' }, top: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
  },
  run: async (input, settings, context) => {
    const work = createWork(context);
    const directed = settings['directed'] !== false;
    const normalized = settings['normalized'] === true;
    const top = typeof settings['top'] === 'number' ? settings['top'] : undefined;
    const graph = await centralGraph(input, work);
    if (graph === null) return refused;
    if (graph.edges.length === 0) {
      await work.finish();
      return { findings: [] };
    }
    const arcs = await arcsOf(graph, directed, work);
    if (arcs === null) return refused;
    const sums = await dependencies(graph.size, arcs, work);
    if (sums === null) return refused;
    const pairs = (graph.size - 1) * (graph.size - 2);
    const rows: Row[] = [];
    const listed = await work.batches(graph.size, (from, to) => {
      for (let index = from; index < to; index += 1) {
        const node = input.nodes[index];
        if (node === undefined) continue;
        const raw = directed ? at(sums, index) : at(sums, index) / 2;
        const scaled = normalized ? (pairs > 0 ? (directed ? raw / pairs : (raw * 2) / pairs) : 0) : raw;
        rows.push({ id: node.id, node: node.ref, score: published(scaled) });
      }
    });
    if (!listed) return refused;
    const ordered = await work.sorted(rows, (left, right) => right.score - left.score || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    if (ordered === null) return refused;
    const ranking = (top === undefined ? ordered : ordered.slice(0, top)).map((row, index) => ({ node: row.node, rank: index + 1, score: row.score }));
    const evidence = await evidenceOf(graph.edges, work);
    if (evidence === null) return refused;
    await work.finish();
    return { findings: [rankingFinding({ measure: 'betweenness', directed, normalized, ranking }, evidence, graph.size, ranking.length)] };
  },
};
