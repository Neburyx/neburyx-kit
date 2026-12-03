import type { Finding, JsonObject } from '@neburyx-kit/contracts';
import GraphModule from 'graphology';
import LouvainModule from 'graphology-communities-louvain';
import type { AlgorithmOutput, AnalysisInput } from './algorithm.ts';
import { exactInput, published } from './centrality-graph.ts';
import { elementKey } from './prepare.ts';
import { defineSynchronous, type SynchronousContext } from './synchronous.ts';

interface SimpleGraph {
  addNode(key: string): void;
  addEdge(from: string, to: string, attributes: { weight: number }): void;
}

interface LouvainOptions {
  getEdgeWeight: string;
  resolution: number;
  rng: () => number;
  randomWalk: boolean;
}

/** Both packages are CommonJS: loaded as an ES module, the default import is the value they export, which their declarations describe as a namespace. */
const Graph = GraphModule as unknown as new (options: { type: 'undirected'; multi: boolean }) => SimpleGraph;
const louvain = LouvainModule as unknown as { detailed(graph: SimpleGraph, options: LouvainOptions): { communities: Record<string, number>; modularity: number } };

const refused: AlgorithmOutput = { findings: [], usable: false, notDone: [{ code: 'limit-steps' }] };

/** A small seeded generator with a fixed sequence for each seed. */
function seeded(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

interface Counted {
  readonly edge: AnalysisInput['edges'][number];
  readonly low: number;
  readonly high: number;
}

const number = (value: unknown, fallback: number): number => (typeof value === 'number' ? value : fallback);

/**
 * Louvain on the undirected graph of the input, run in a worker. Steps are charged before the work, in three parts of `n + m` units each: building the graph,
 * the run (a floor, since the run cannot be metered from outside) and building the findings. An input with no counted edge is charged the build alone.
 */
function memberRef(input: AnalysisInput, member: number): JsonObject {
  const node = input.nodes[member];
  if (node === undefined) throw new Error('the community run named a node the input does not have');
  return node.ref;
}

export function louvainBody(input: AnalysisInput, settings: JsonObject, context: SynchronousContext): AlgorithmOutput {
  const size = input.nodes.length;
  const charge = size + input.edges.length;
  if (!context.step(charge)) return refused;
  const position = new Map<string, number>();
  input.nodes.forEach((node, index) => position.set(node.id, index));
  const counted: Counted[] = [];
  const weights = new Map<number, number>();
  for (const edge of input.edges) {
    const start = position.get(elementKey(edge.from));
    const end = position.get(elementKey(edge.to));
    if (start === undefined || end === undefined || start === end) continue;
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    counted.push({ edge, low, high });
    const key = low * size + high;
    weights.set(key, (weights.get(key) ?? 0) + 1);
  }
  if (counted.length === 0) return { findings: [] };
  if (!context.step(charge)) return refused;

  const graph = new Graph({ type: 'undirected', multi: false });
  for (let index = 0; index < size; index += 1) graph.addNode(String(index));
  for (const key of [...weights.keys()].sort((left, right) => left - right)) graph.addEdge(String(Math.floor(key / size)), String(key % size), { weight: weights.get(key) ?? 1 });
  const detailed = louvain.detailed(graph, { getEdgeWeight: 'weight', resolution: number(settings['resolution'], 1), rng: seeded(number(settings['seed'], 0)), randomWalk: true });
  if (!context.step(charge)) return refused;

  const members = new Map<number, number[]>();
  for (let index = 0; index < size; index += 1) {
    const community = detailed.communities[String(index)];
    if (community === undefined) throw new Error('the community run left a node without a community');
    const list = members.get(community);
    if (list === undefined) members.set(community, [index]);
    else list.push(index);
  }
  const internal = new Map<number, Counted[]>();
  for (const item of counted) {
    const community = detailed.communities[String(item.low)];
    if (community === undefined || community !== detailed.communities[String(item.high)]) continue;
    const list = internal.get(community);
    if (list === undefined) internal.set(community, [item]);
    else list.push(item);
  }
  const groups = [...members.entries()]
    .filter(([community, list]) => list.length >= 2 && (internal.get(community)?.length ?? 0) > 0)
    .map(([community, list]) => ({ list, edges: internal.get(community) ?? [] }))
    .sort((left, right) => right.list.length - left.list.length || (left.list[0] ?? 0) - (right.list[0] ?? 0));
  const grouped = groups.reduce((total, group) => total + group.list.length, 0);
  const kept = typeof settings['top'] === 'number' ? groups.slice(0, settings['top']) : groups;

  const summary: Finding = {
    payload: { measure: 'louvain', seed: number(settings['seed'], 0), resolution: number(settings['resolution'], 1), modularity: published(detailed.modularity), communities: groups.length, singletons: size - grouped },
    evidence: counted.map((item) => item.edge.ref),
    counts: [
      { name: 'nodes', count: exactInput(size) },
      { name: 'edges', count: exactInput(counted.length) },
      { name: 'communities', count: exactInput(groups.length) },
      { name: 'singletons', count: exactInput(size - grouped) },
    ],
  };
  const findings: Finding[] = kept.map((group, index) => ({
    payload: { community: `c${index + 1}`, size: group.list.length, members: group.list.map((member) => memberRef(input, member)) },
    evidence: group.edges.map((item) => item.edge.ref),
    counts: [
      { name: 'members', count: exactInput(group.list.length) },
      { name: 'edges', count: exactInput(group.edges.length) },
    ],
  }));
  return { findings: [summary, ...findings] };
}

/** The function a worker calls. */
export const louvainCommunitiesInWorker = defineSynchronous(louvainBody);
