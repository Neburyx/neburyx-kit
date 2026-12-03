import type { JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmOutput, CooperativeAlgorithm } from './algorithm.ts';
import { centralGraph, evidenceOf, exactInput, rankingFinding } from './centrality-graph.ts';
import { createWork } from './centrality-work.ts';

const RANK_BY = ['total', 'in', 'out'] as const;
type RankBy = (typeof RANK_BY)[number];

interface Row {
  readonly id: string;
  readonly node: JsonObject;
  readonly in: number;
  readonly out: number;
  readonly undirected: number;
  readonly total: number;
}

const refused: AlgorithmOutput = { findings: [], usable: false, notDone: [{ code: 'limit-steps' }] };

const bucket = (value: unknown): RankBy => RANK_BY.find((name) => name === value) ?? 'total';

/**
 * The number of edges of every node: edges into it, out of it and undirected, and their sum. A self-loop counts in no bucket and every parallel edge counts. The nodes
 * are ranked by one bucket, highest first, equal values by the node's canonical key. One finding holds the whole ranking and cites every counted edge.
 */
export const degreeCentrality: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'degree_centrality',
  version: '1.0.0',
  settingsSchema: {
    type: 'object',
    properties: { rankBy: { type: 'string', enum: [...RANK_BY] }, top: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
  },
  run: async (input, settings, context) => {
    const work = createWork(context);
    const rankBy = bucket(settings['rankBy']);
    const top = typeof settings['top'] === 'number' ? settings['top'] : undefined;
    const graph = await centralGraph(input, work);
    if (graph === null) return refused;
    const into = new Array<number>(graph.size).fill(0);
    const out = new Array<number>(graph.size).fill(0);
    const undirected = new Array<number>(graph.size).fill(0);
    const counted = await work.batches(graph.edges.length, (from, to) => {
      for (const item of graph.edges.slice(from, to)) {
        if (item.directed) {
          out[item.from] = (out[item.from] ?? 0) + 1;
          into[item.to] = (into[item.to] ?? 0) + 1;
        } else {
          undirected[item.from] = (undirected[item.from] ?? 0) + 1;
          undirected[item.to] = (undirected[item.to] ?? 0) + 1;
        }
      }
    });
    if (!counted) return refused;
    if (graph.edges.length === 0) {
      await work.finish();
      return { findings: [] };
    }
    const rows: Row[] = [];
    const listed = await work.batches(graph.size, (from, to) => {
      for (let index = from; index < to; index += 1) {
        const node = input.nodes[index];
        if (node === undefined) continue;
        const [a, b, c] = [into[index] ?? 0, out[index] ?? 0, undirected[index] ?? 0];
        rows.push({ id: node.id, node: node.ref, in: a, out: b, undirected: c, total: a + b + c });
      }
    });
    if (!listed) return refused;
    const ordered = await work.sorted(rows, (left, right) => right[rankBy] - left[rankBy] || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    if (ordered === null) return refused;
    const kept = top === undefined ? ordered : ordered.slice(0, top);
    const evidence = await evidenceOf(graph.edges, work);
    if (evidence === null) return refused;
    const ranking = kept.map((row, index) => ({ node: row.node, rank: index + 1, score: row[rankBy], in: exactInput(row.in), out: exactInput(row.out), undirected: exactInput(row.undirected), total: exactInput(row.total) }));
    await work.finish();
    return { findings: [rankingFinding({ measure: 'degree', rankBy, ranking }, evidence, graph.size, ranking.length)] };
  },
};
