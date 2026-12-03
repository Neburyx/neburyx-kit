import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { actorNode, coverageOf, exactCount, nothingBeyond, party, storedEdge } from '../build.ts';
import { stationary, type Arc } from './stationary.ts';
import type { CaseBuilder, CentralityAnswer, CentralityRow } from '../types.ts';

const pad = (value: number): string => String(value).padStart(3, '0');

interface Buckets {
  readonly in: number;
  readonly out: number;
  readonly undirected: number;
}

/** The degree answer for one bucket to rank by, from the buckets written for each node by hand from the scenario. */
const degreeAnswer = (buckets: Readonly<Record<string, Buckets>>, rankBy: 'total' | 'in' | 'out'): CentralityAnswer => ({
  measure: 'degree',
  settings: { rankBy },
  rows: Object.entries(buckets)
    .map(([node, own]): CentralityRow => {
      const total = own.in + own.out + own.undirected;
      return { node, score: rankBy === 'total' ? total : own[rankBy], in: own.in, out: own.out, undirected: own.undirected, total };
    })
    .sort(byScoreThenId),
});

/** An answer from the scores written for each node by hand from the scenario, rounded to the 12 places the algorithms publish, so that ties are ordered by the published score. */
const scoreAnswer = (measure: CentralityAnswer['measure'], settings: CentralityAnswer['settings'], scores: Readonly<Record<string, number>>): CentralityAnswer => ({
  measure,
  settings,
  rows: Object.entries(scores)
    .map(([node, score]): CentralityRow => ({ node, score: Number(score.toFixed(12)) }))
    .sort(byScoreThenId),
});

/** The betweenness answers of a case: counts of pairs written from the scenario, the ordered pairs of the arcs and the unordered pairs of the undirected graph. */
const betweennessAnswers = (nodes: number, directed: Readonly<Record<string, number>>, undirected: Readonly<Record<string, number>>): CentralityAnswer[] => {
  const pairs = (nodes - 1) * (nodes - 2);
  const scaled = (scores: Readonly<Record<string, number>>, factor: number) => Object.fromEntries(Object.entries(scores).map(([node, score]) => [node, (score * factor) / pairs]));
  return [
    scoreAnswer('betweenness', { directed: true, normalized: false }, directed),
    scoreAnswer('betweenness', { directed: true, normalized: true }, scaled(directed, 1)),
    scoreAnswer('betweenness', { directed: false, normalized: false }, undirected),
    scoreAnswer('betweenness', { directed: false, normalized: true }, scaled(undirected, 2)),
  ];
};

const DAMPING = 0.85;
const STATIONARY = { damping: DAMPING, tolerance: 1e-14, maxIterations: 1000 } as const;

/** The PageRank answers of a case from its transition table: the stationary scores for arcs followed as written and for every edge taken both ways. */
const stationaryAnswers = (names: readonly string[], directed: readonly Arc[], undirected: readonly Arc[]): CentralityAnswer[] =>
  [
    { settings: { directed: true, ...STATIONARY }, arcs: directed },
    { settings: { directed: false, ...STATIONARY }, arcs: undirected },
  ].map(({ settings, arcs }) => scoreAnswer('pagerank', settings, Object.fromEntries(stationary(names.length, arcs, DAMPING).map((score, index) => [names[index] ?? '', score]))));

const degreeAnswers = (buckets: Readonly<Record<string, Buckets>>): CentralityAnswer[] => (['total', 'in', 'out'] as const).map((rankBy) => degreeAnswer(buckets, rankBy));

const byScoreThenId = (left: CentralityRow, right: CentralityRow): number => right.score - left.score || (left.node < right.node ? -1 : left.node > right.node ? 1 : 0);

/**
 * PageRank on the star from its parameters. Directed: the `inward` leaves point at the hub, the hub points at the other `outward` leaves, which have no outgoing arc.
 * With c = (1 - d) / n and n = k + 1, an inward leaf holds c / (1 - (d * outward + d^2 * (1 + d * inward)) / n), the hub that times (1 + d * inward), and an outward leaf
 * the inward leaf times (1 + d * (1 + d * inward) / outward). Undirected: a leaf holds c * (1 + d / k) / (1 - d^2) and the hub c + d * k * that.
 * One iteration from the uniform start 1/n: an inward leaf holds c + d * outward / n^2, the hub that plus d * inward / n, an outward leaf that plus d / (n * outward).
 */
const starPageRank = (leaves: number, inward: number): CentralityAnswer[] => {
  const d = DAMPING;
  const n = leaves + 1;
  const outward = leaves - inward;
  const c = (1 - d) / n;
  const leaf = (index: number) => `p-${pad(index + 1)}`;
  const inwardLeaf = c / (1 - (d * outward + d * d * (1 + d * inward)) / n);
  const hub = inwardLeaf * (1 + d * inward);
  const outwardLeaf = inwardLeaf * (1 + (d * (1 + d * inward)) / outward);
  const stationaryDirected: Record<string, number> = { 'p-000': hub };
  for (let index = 0; index < leaves; index += 1) stationaryDirected[leaf(index)] = index < inward ? inwardLeaf : outwardLeaf;
  const undirectedLeaf = (c * (1 + d / leaves)) / (1 - d * d);
  const stationaryUndirected: Record<string, number> = { 'p-000': c + d * leaves * undirectedLeaf };
  for (let index = 0; index < leaves; index += 1) stationaryUndirected[leaf(index)] = undirectedLeaf;
  const base = c + (d * outward) / (n * n);
  const once: Record<string, number> = { 'p-000': base + (d * inward) / n };
  for (let index = 0; index < leaves; index += 1) once[leaf(index)] = index < inward ? base : base + d / (n * outward);
  return [
    scoreAnswer('pagerank', { directed: true, ...STATIONARY }, stationaryDirected),
    scoreAnswer('pagerank', { directed: false, ...STATIONARY }, stationaryUndirected),
    scoreAnswer('pagerank', { directed: true, damping: d, maxIterations: 1 }, once),
  ];
};

/**
 * A hub and k leaves, k drawn from the seed. The first `inward` leaves point at the hub and the others are pointed at by it, so the hub has both
 * incoming and outgoing edges. Every degree is written from k and `inward`.
 */
const centralityStar: CaseBuilder = {
  name: 'centrality-star',
  build(rng) {
    const leaves = rng.between(3, 9);
    const inward = rng.between(1, leaves - 1);
    const hub = party(`p-${pad(0)}`);
    const nodes = Array.from({ length: leaves + 1 }, (_, index) => actorNode(`p-${pad(index)}`));
    const edges: ProjectionEdge[] = Array.from({ length: leaves }, (_, index) => {
      const leaf = party(`p-${pad(index + 1)}`);
      return index < inward ? storedEdge('LINKED', leaf, hub, `e-${pad(index + 1)}`) : storedEdge('LINKED', hub, leaf, `e-${pad(index + 1)}`);
    });
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(leaves, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const rows: CentralityRow[] = [
      { node: 'p-000', score: leaves, in: inward, out: leaves - inward, undirected: 0, total: leaves },
      ...Array.from({ length: leaves }, (_, index): CentralityRow => (index < inward ? { node: `p-${pad(index + 1)}`, score: 1, in: 0, out: 1, undirected: 0, total: 1 } : { node: `p-${pad(index + 1)}`, score: 1, in: 1, out: 0, undirected: 0, total: 1 })),
    ].sort(byScoreThenId);
    return {
      summary: 'A hub with a drawn number of leaves, some pointing at it and some pointed at by it, for the centrality measures.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: {
        coverage,
        centrality: [
          { measure: 'degree', settings: { rankBy: 'total' }, rows },
          ...starPageRank(leaves, inward),
          ...betweennessAnswers(
            leaves + 1,
            { 'p-000': inward * (leaves - inward), ...Object.fromEntries(Array.from({ length: leaves }, (_, index) => [`p-${pad(index + 1)}`, 0])) },
            { 'p-000': (leaves * (leaves - 1)) / 2, ...Object.fromEntries(Array.from({ length: leaves }, (_, index) => [`p-${pad(index + 1)}`, 0])) },
          ),
        ],
      },
    };
  },
};

/** On a ring every node holds 1/n, whichever way the edges are followed, and the uniform start is already stationary: the run converges in one iteration. */
const ringPageRank = (size: number): CentralityAnswer[] => {
  const scores = Object.fromEntries(Array.from({ length: size }, (_, index) => [`p-${pad(index)}`, 1 / size]));
  return [
    scoreAnswer('pagerank', { directed: true }, scores),
    scoreAnswer('pagerank', { directed: false }, scores),
    scoreAnswer('pagerank', { directed: true, maxIterations: 1 }, scores),
  ];
};

/** A ring of n nodes, n drawn from the seed, each pointing at the next: every node has one edge in and one out. */
const centralityRing: CaseBuilder = {
  name: 'centrality-ring',
  build(rng) {
    const size = rng.between(4, 10);
    const nodes = Array.from({ length: size }, (_, index) => actorNode(`p-${pad(index)}`));
    const edges: ProjectionEdge[] = nodes.map((_, index) => storedEdge('LINKED', party(`p-${pad(index)}`), party(`p-${pad((index + 1) % size)}`), `e-${pad(index)}`));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(size, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const buckets = Object.fromEntries(nodes.map((_, index) => [`p-${pad(index)}`, { in: 1, out: 1, undirected: 0 }]));
    const directed = Object.fromEntries(nodes.map((_, index) => [`p-${pad(index)}`, ((size - 1) * (size - 2)) / 2]));
    const undirected = Object.fromEntries(nodes.map((_, index) => [`p-${pad(index)}`, size % 2 === 1 ? ((size - 1) * (size - 3)) / 8 : ((size - 2) * (size - 2)) / 8]));
    return {
      summary: 'A ring of a drawn size, each node pointing at the next, for the centrality measures.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: { coverage, centrality: [...degreeAnswers(buckets), ...betweennessAnswers(size, directed, undirected), ...ringPageRank(size)] },
    };
  },
};

/** A chain of n nodes, n drawn from the seed, each pointing at the next: the first has no edge in and the last none out. */
const centralityChain: CaseBuilder = {
  name: 'centrality-chain',
  build(rng) {
    const size = rng.between(3, 9);
    const nodes = Array.from({ length: size }, (_, index) => actorNode(`p-${pad(index)}`));
    const edges: ProjectionEdge[] = Array.from({ length: size - 1 }, (_, index) => storedEdge('LINKED', party(`p-${pad(index)}`), party(`p-${pad(index + 1)}`), `e-${pad(index)}`));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(size - 1, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const buckets = Object.fromEntries(nodes.map((_, index) => [`p-${pad(index)}`, { in: index === 0 ? 0 : 1, out: index === size - 1 ? 0 : 1, undirected: 0 }]));
    const between = Object.fromEntries(nodes.map((_, index) => [`p-${pad(index)}`, index * (size - 1 - index)]));
    return {
      summary: 'A chain of a drawn size, each node pointing at the next, for the centrality measures.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: { coverage, centrality: [...degreeAnswers(buckets), ...betweennessAnswers(size, between, between)] },
    };
  },
};

/**
 * Six nodes with every kind of edge: `copies` parallel edges from p-000 to p-001 (copies drawn from the seed) and one back, an undirected edge between p-001 and p-002,
 * a self-loop on p-002, a directed edge from p-002 to p-003 and from p-003 to p-004, an undirected edge between p-003 and p-004, and p-005 with no edge.
 */
const centralityMixed: CaseBuilder = {
  name: 'centrality-mixed',
  build(rng) {
    const copies = rng.between(2, 4);
    const node = (index: number) => party(`p-${pad(index)}`);
    const undirected = (stableId: string, from: number, to: number): ProjectionEdge => ({ ...storedEdge('LINKED', node(from), node(to), stableId), direction: 'undirected' });
    const edges: ProjectionEdge[] = [
      ...Array.from({ length: copies }, (_, index) => storedEdge('LINKED', node(0), node(1), `e-${pad(index)}`)),
      storedEdge('LINKED', node(1), node(0), 'e-100'),
      undirected('e-101', 1, 2),
      storedEdge('LINKED', node(2), node(2), 'e-102'),
      storedEdge('LINKED', node(2), node(3), 'e-103'),
      storedEdge('LINKED', node(3), node(4), 'e-104'),
      undirected('e-105', 3, 4),
    ];
    const nodes = Array.from({ length: 6 }, (_, index) => actorNode(`p-${pad(index)}`));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edges.length, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const buckets = {
      'p-000': { in: 1, out: copies, undirected: 0 },
      'p-001': { in: copies, out: 1, undirected: 1 },
      'p-002': { in: 0, out: 1, undirected: 1 },
      'p-003': { in: 1, out: 1, undirected: 1 },
      'p-004': { in: 1, out: 0, undirected: 1 },
      'p-005': { in: 0, out: 0, undirected: 0 },
    };
    return {
      summary: 'Parallel, reciprocal, undirected and self-loop edges, and a node with no edge, for the centrality measures.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: {
        coverage,
        centrality: [
          ...degreeAnswers(buckets),
          ...stationaryAnswers(
            ['p-000', 'p-001', 'p-002', 'p-003', 'p-004', 'p-005'],
            [[0, 1, copies], [1, 0, 1], [1, 2, 1], [2, 1, 1], [2, 3, 1], [3, 4, 2], [4, 3, 1]],
            [[0, 1, copies + 1], [1, 0, copies + 1], [1, 2, 1], [2, 1, 1], [2, 3, 1], [3, 2, 1], [3, 4, 2], [4, 3, 2]],
          ),
          ...betweennessAnswers(6, { 'p-000': 0, 'p-001': 4, 'p-002': 4, 'p-003': 3, 'p-004': 0, 'p-005': 0 }, { 'p-000': 0, 'p-001': 3, 'p-002': 4, 'p-003': 3, 'p-004': 0, 'p-005': 0 }),
        ],
      },
    };
  },
};

const pad4 = (value: number): string => String(value).padStart(4, '0');

/** The number of layers of the layered case: enough for the shortest paths between the source and the sink to outnumber what a double holds (2^1100). */
const LAYER_COUNT = 1100;

/**
 * A source, `LAYER_COUNT` layers of two nodes and a sink. The source points at both nodes of the first layer, both nodes of each layer point at both nodes of the next,
 * and both nodes of the last layer point at the sink. A node of layer i of k lies on half the shortest paths between every node before its layer and every node after it:
 * its betweenness over the arcs is (2i - 1)(2k - 2i + 1) / 2, and the source and the sink have none.
 */
const centralityLayers: CaseBuilder = {
  name: 'centrality-layers',
  build() {
    const layers = LAYER_COUNT;
    const nodeId = (index: number) => `p-${pad4(index)}`;
    const last = 2 * layers + 1;
    const nodes = Array.from({ length: last + 1 }, (_, index) => actorNode(nodeId(index)));
    const pairs: [number, number][] = [[0, 1], [0, 2]];
    for (let layer = 1; layer < layers; layer += 1) for (const from of [2 * layer - 1, 2 * layer]) for (const to of [2 * layer + 1, 2 * layer + 2]) pairs.push([from, to]);
    pairs.push([2 * layers - 1, last], [2 * layers, last]);
    const edges: ProjectionEdge[] = pairs.map(([from, to], index) => storedEdge('LINKED', party(nodeId(from)), party(nodeId(to)), `e-${pad4(index)}`));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edges.length, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const scores: Record<string, number> = { [nodeId(0)]: 0, [nodeId(last)]: 0 };
    for (let layer = 1; layer <= layers; layer += 1) for (const index of [2 * layer - 1, 2 * layer]) scores[nodeId(index)] = ((2 * layer - 1) * (2 * layers - 2 * layer + 1)) / 2;
    return {
      summary: 'A source, 1100 layers of two nodes each linked to both nodes of the next, and a sink: more shortest paths than a double holds.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: { coverage, centrality: [scoreAnswer('betweenness', { directed: true, normalized: false }, scores)] },
    };
  },
};

/**
 * A chain of three nodes, each pointing at the next, and `isolated` nodes with no edge, `isolated` drawn from the seed. The last node of the chain has no outgoing arc and
 * its score is spread over all nodes; an isolated node still holds its share.
 */
const centralityDangling: CaseBuilder = {
  name: 'centrality-dangling',
  build(rng) {
    const isolated = rng.between(1, 3);
    const size = 3 + isolated;
    const names = Array.from({ length: size }, (_, index) => `p-${pad(index)}`);
    const nodes = names.map((name) => actorNode(name));
    const edges: ProjectionEdge[] = [storedEdge('LINKED', party('p-000'), party('p-001'), 'e-000'), storedEdge('LINKED', party('p-001'), party('p-002'), 'e-001')];
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(2, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    return {
      summary: 'A chain of three nodes whose last node has no outgoing edge, and a drawn number of nodes with no edge, for PageRank.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: {
        coverage,
        centrality: stationaryAnswers(
          names,
          [[0, 1, 1], [1, 2, 1]],
          [[0, 1, 1], [1, 0, 1], [1, 2, 1], [2, 1, 1]],
        ),
      },
    };
  },
};

/** The cases that carry known centrality answers. They are a list of their own: the default set and its pinned bytes do not change. */
export const centralityCases: readonly CaseBuilder[] = [centralityChain, centralityDangling, centralityLayers, centralityMixed, centralityRing, centralityStar];
