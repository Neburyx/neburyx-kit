import { compareDateTimes, isJsonValue, type CountLabel, type Finding, type JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmContext, AlgorithmOutput, AnalysisInput, CooperativeAlgorithm, LimitStopCode, PreparedEdge, TimeSpan } from './algorithm.ts';
import { canonicalJson } from './canonical.ts';
import { elementKey } from './prepare.ts';

export const FIND_CYCLES_NAME = 'find_cycles';
export const FIND_CYCLES_VERSION = '1.0.0';

export interface FindCyclesSettings {
  readonly maxLength?: number;
  readonly increasingTime?: boolean;
}

const BATCH = 256;
const isJsonObject = (value: unknown): value is JsonObject => isJsonValue(value) && typeof value === 'object' && value !== null && !Array.isArray(value);

interface Traversal {
  readonly edge: PreparedEdge;
  readonly from: string;
  readonly to: string;
}

interface Walk {
  readonly nodes: readonly string[];
  readonly edges: readonly PreparedEdge[];
}

interface Frame {
  readonly node: string;
  next: number;
}

type Stop = { readonly code: LimitStopCode; readonly count: CountLabel };
type Found = { readonly findings: Finding[]; readonly stop?: Stop };

const UNKNOWN: CountLabel = { quality: 'unknown', scope: 'input' };
const stopped = (code: LimitStopCode, count: CountLabel): Stop => ({ code, count });
const cycleStop = (): Stop => stopped('limit-cycles', { quality: 'lowerBound', value: 1, scope: 'input' });
const stepStop = (): Stop => stopped('limit-steps', UNKNOWN);

interface Search {
  readonly out: ReadonlyMap<string, readonly Traversal[]>;
  readonly finding: (walk: Walk) => Finding;
}

function stepper(context: AlgorithmContext): () => Promise<boolean> {
  let since = 0;
  return async () => {
    since += 1;
    if (since >= BATCH) {
      since = 0;
      await context.checkpoint();
    }
    return context.step();
  };
}

/** What both searches share: the ways out of each node (a directed edge one way, an undirected edge both) and the finding built from a walk. Undefined when the step limit ends the setup. */
async function prepare(input: AnalysisInput, step: () => Promise<boolean>): Promise<Search | undefined> {
  const out = new Map<string, Traversal[]>();
  const add = (from: string, to: string, edge: PreparedEdge): void => {
    const held = out.get(from);
    if (held === undefined) out.set(from, [{ edge, from, to }]);
    else held.push({ edge, from, to });
  };
  for (const edge of input.edges) {
    if (!(await step())) return undefined;
    const from = elementKey(edge.from);
    const to = elementKey(edge.to);
    add(from, to, edge);
    if (edge.direction === 'undirected' && from !== to) add(to, from, edge);
  }
  const nodeJson = new Map<string, JsonObject>();
  const edgeJson = new Map<string, JsonObject>();
  const nodeRefs = new Map(input.nodes.map((node) => [node.id, node.ref]));
  const jsonOf = (cache: Map<string, JsonObject>, id: string, ref: unknown): JsonObject => {
    const held = cache.get(id);
    if (held !== undefined) return held;
    const made: unknown = JSON.parse(canonicalJson(ref));
    if (!isJsonObject(made)) throw new TypeError('a reference is not a JSON object');
    cache.set(id, made);
    return made;
  };
  const finding = (walk: Walk): Finding => ({
    payload: { length: walk.edges.length, nodes: walk.nodes.map((id) => jsonOf(nodeJson, id, nodeRefs.get(id))), edges: walk.edges.map((edge) => jsonOf(edgeJson, edge.id, edge.ref)) },
    evidence: walk.edges.map((edge) => edge.ref),
    counts: [{ name: 'length', count: { quality: 'exact', value: walk.edges.length, scope: 'input' } }],
  });
  return { out, finding };
}

const compareEdges = (left: Walk, right: Walk): number => {
  for (let at = 0; at < Math.min(left.edges.length, right.edges.length); at += 1) {
    const one = left.edges[at]?.id ?? '';
    const other = right.edges[at]?.id ?? '';
    if (one !== other) return one < other ? -1 : 1;
  }
  return left.edges.length - right.edges.length;
};

/**
 * Every cycle up to `bound` edges, each once. A cycle starts at its node with the smallest canonical key, so the search from each node looks only at larger
 * keys; a cycle of undirected edges only could be walked both ways and is kept in the direction whose first edge key is smaller than its last.
 * The cycles come in the order of the start node and then of the edge keys, which is the order the depth-first search meets them.
 */
async function structural(input: AnalysisInput, bound: number, context: AlgorithmContext, step: () => Promise<boolean>, search: Search): Promise<Found> {
  const findings: Finding[] = [];
  for (const start of input.nodes) {
    await context.checkpoint();
    const pathNodes: string[] = [start.id];
    const pathEdges: Traversal[] = [];
    const stack: Frame[] = [{ node: start.id, next: 0 }];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame === undefined) break;
      const option = (search.out.get(frame.node) ?? [])[frame.next];
      if (option === undefined) {
        stack.pop();
        pathNodes.pop();
        pathEdges.pop();
        continue;
      }
      frame.next += 1;
      if (!(await step())) return { findings, stop: stepStop() };
      if (pathEdges.some((held) => held.edge.id === option.edge.id)) continue;
      const length = pathEdges.length + 1;
      if (option.to === start.id) {
        const edges = [...pathEdges, option].map((held) => held.edge);
        if (length > 1 && edges.every((edge) => edge.direction === 'undirected') && !((edges[0]?.id ?? '') < (edges[length - 1]?.id ?? ''))) continue;
        if (!context.cycle()) return { findings, stop: cycleStop() };
        findings.push(search.finding({ nodes: pathNodes, edges }));
      } else if (length < bound && option.to > start.id && !pathNodes.includes(option.to)) {
        pathNodes.push(option.to);
        pathEdges.push(option);
        stack.push({ node: option.to, next: 0 });
      }
    }
  }
  return { findings };
}

/**
 * Cycles whose times increase: some rotation of the edges where the last time of each edge is before the first time of the next. Each timed edge is tried as the
 * earliest edge of a cycle, so a cycle is found from that edge only. A cycle of two undirected edges can start from either end of its earliest edge and is kept
 * from the end with the smaller node key. The cycles found from one starting edge are ordered by their edge keys before they are counted, so the cap keeps a fixed prefix.
 * An edge with no time is counted as skipped by the read and is in no cycle.
 */
async function increasing(input: AnalysisInput, bound: number, context: AlgorithmContext, step: () => Promise<boolean>, search: Search): Promise<Found> {
  const times = new Map<string, TimeSpan>();
  const findings: Finding[] = [];
  for (const edge of input.edges) {
    if (!(await step())) return { findings, stop: stepStop() };
    const time = context.read.time(edge);
    if (time !== undefined) times.set(edge.id, time);
  }
  for (const first of input.edges) {
    if (!times.has(first.id)) continue;
    await context.checkpoint();
    if (!(await step())) return { findings, stop: stepStop() };
    const from = elementKey(first.from);
    const to = elementKey(first.to);
    if (from !== to && bound < 2) continue;
    const orientations: Traversal[] = [{ edge: first, from, to }, ...(first.direction === 'undirected' && from !== to ? [{ edge: first, from: to, to: from }] : [])];
    const candidates: Walk[] = [];
    for (const orientation of orientations) {
      const start = orientation.from;
      if (orientation.to === start) {
        candidates.push({ nodes: [start], edges: [first] });
        continue;
      }
      const pathNodes: string[] = [start, orientation.to];
      const pathEdges: Traversal[] = [orientation];
      const stack: Frame[] = [{ node: orientation.to, next: 0 }];
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        if (frame === undefined) break;
        const option = (search.out.get(frame.node) ?? [])[frame.next];
        if (option === undefined) {
          stack.pop();
          pathNodes.pop();
          pathEdges.pop();
          continue;
        }
        frame.next += 1;
        if (!(await step())) return { findings, stop: stepStop() };
        const time = times.get(option.edge.id);
        const previous = times.get(pathEdges[pathEdges.length - 1]?.edge.id ?? '');
        if (time === undefined || previous === undefined || compareDateTimes(previous.last, time.first) >= 0) continue;
        if (pathEdges.some((held) => held.edge.id === option.edge.id)) continue;
        const length = pathEdges.length + 1;
        if (option.to === start) {
          const edges = [...pathEdges, option].map((held) => held.edge);
          if (length === 2 && edges.every((edge) => edge.direction === 'undirected') && start > (pathNodes[1] ?? '')) continue;
          candidates.push({ nodes: [...pathNodes], edges });
        } else if (length < bound && !pathNodes.includes(option.to)) {
          pathNodes.push(option.to);
          pathEdges.push(option);
          stack.push({ node: option.to, next: 0 });
        }
      }
    }
    for (const walk of candidates.sort(compareEdges)) {
      if (!context.cycle()) return { findings, stop: cycleStop() };
      findings.push(search.finding(walk));
    }
  }
  return { findings };
}

/**
 * The cycle finder: closed walks over the edges of the input up to a length (`maxLength`, default the run's path limit), each reported once and citing
 * its edges in walk order. A length above the run's path limit is searched up to the limit and reported as `limit-path-length`.
 */
export const findCycles: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: FIND_CYCLES_NAME,
  version: FIND_CYCLES_VERSION,
  settingsSchema: {
    type: 'object',
    properties: { maxLength: { type: 'integer', minimum: 1 }, increasingTime: { type: 'boolean' } },
    additionalProperties: false,
  },
  run: async (input, settings, context): Promise<AlgorithmOutput> => {
    const limit = context.limits.maxPathLength;
    const requested = typeof settings['maxLength'] === 'number' ? settings['maxLength'] : limit;
    const bound = Math.min(requested, limit);
    const cut: Stop[] = requested > limit ? [stopped('limit-path-length', UNKNOWN)] : [];
    const step = stepper(context);
    const search = await prepare(input, step);
    const { findings, stop } = search === undefined ? { findings: [], stop: stepStop() } : await (settings['increasingTime'] === true ? increasing : structural)(input, bound, context, step, search);
    const notDone = [...cut, ...(stop === undefined ? [] : [stop])];
    return notDone.length === 0 ? { findings } : { findings, notDone };
  },
};
