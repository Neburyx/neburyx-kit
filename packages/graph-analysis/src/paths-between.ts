import type { ElementRef, Finding, JsonObject, JsonValue } from '@neburyx-kit/contracts';
import type { AlgorithmContext, AlgorithmOutput, AnalysisInput, CooperativeAlgorithm, PreparedEdge, PreparedNode } from './algorithm.ts';
import { canonicalJson } from './canonical.ts';

const ELEMENT_SCHEMA: JsonObject = {
  type: 'object',
  properties: { sourceId: { type: 'string', minLength: 1 }, entityType: { type: 'string', minLength: 1 }, stableId: { type: 'string', minLength: 1 } },
  required: ['sourceId', 'entityType', 'stableId'],
  additionalProperties: false,
};

const BATCH = 64;

interface Crossing {
  readonly edge: PreparedEdge;
  readonly to: string;
}

type Lists = Map<string, Crossing[]>;

interface Run {
  readonly context: AlgorithmContext;
  readonly found: Map<number, Finding[]>;
  readonly lengths: number[];
  cut: boolean;
  stopped: boolean;
  spend(count?: number): Promise<boolean>;
}

const isObject = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

function elementKey(value: JsonValue | undefined): string | undefined {
  if (!isObject(value)) return undefined;
  const { sourceId, entityType, stableId } = value;
  if (typeof sourceId !== 'string' || typeof entityType !== 'string' || typeof stableId !== 'string') return undefined;
  return canonicalJson({ sourceId, entityType, stableId });
}

function addCrossing(lists: Lists, key: string, crossing: Crossing): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [crossing]);
  else list.push(crossing);
}

function createRun(context: AlgorithmContext): Run {
  const run: Run = {
    context,
    found: new Map(),
    lengths: [],
    cut: false,
    stopped: false,
    async spend(count = 1) {
      await context.checkpoint();
      if (!context.step(count)) run.stopped = true;
      return !run.stopped;
    },
  };
  return run;
}

// The search crosses edges in canonical key order, so each length bucket is already ordered and `lengths` is a min-heap of the lengths found, popped in order.
async function finish(run: Run): Promise<AlgorithmOutput> {
  const findings: Finding[] = [];
  for (let length = popLength(run.lengths); length !== undefined; length = popLength(run.lengths)) {
    for (const [index, finding] of (run.found.get(length) ?? []).entries()) {
      if (index % BATCH === 0) await run.context.checkpoint();
      findings.push(finding);
    }
  }
  await run.context.checkpoint();
  const unknown = { quality: 'unknown', scope: 'input' } as const;
  const notDone = [...(run.cut ? [{ code: 'limit-path-length', count: unknown } as const] : []), ...(run.stopped ? [{ code: 'limit-steps', count: unknown } as const] : [])];
  return notDone.length === 0 ? { findings } : { findings, notDone };
}

async function indexNodes(nodes: readonly PreparedNode[], run: Run): Promise<Map<string, PreparedNode>> {
  const held = new Map<string, PreparedNode>();
  for (const [index, node] of nodes.entries()) {
    if (index % BATCH === 0) await run.context.checkpoint();
    held.set(node.id, node);
  }
  return held;
}

async function indexEdges(input: AnalysisInput, run: Run): Promise<{ outgoing: Lists; incoming: Lists } | undefined> {
  const outgoing: Lists = new Map();
  const incoming: Lists = new Map();
  for (const edge of input.edges) {
    if (!(await run.spend())) return undefined;
    const from = canonicalJson(edge.from);
    const to = canonicalJson(edge.to);
    addCrossing(outgoing, from, { edge, to });
    addCrossing(incoming, to, { edge, to: from });
    if (edge.direction === 'undirected') {
      addCrossing(outgoing, to, { edge, to: from });
      addCrossing(incoming, from, { edge, to });
    }
  }
  return { outgoing, incoming };
}

async function reachingTarget(target: string, incoming: Lists, run: Run): Promise<Set<string> | undefined> {
  const reached = new Set<string>([target]);
  const queue = [target];
  for (let head = 0; head < queue.length; head += 1) {
    for (const crossing of incoming.get(queue[head] ?? '') ?? []) {
      if (!(await run.spend())) return undefined;
      if (reached.has(crossing.to)) continue;
      reached.add(crossing.to);
      queue.push(crossing.to);
    }
  }
  return reached;
}

async function continuesAround(start: string, avoided: ReadonlySet<string>, target: string, outgoing: Lists, reachable: ReadonlySet<string>, run: Run): Promise<boolean | undefined> {
  const seen = new Set<string>([start]);
  const pending = [start];
  for (let head = 0; head < pending.length; head += 1) {
    for (const crossing of outgoing.get(pending[head] ?? '') ?? []) {
      if (!(await run.spend())) return undefined;
      if (crossing.to === target) return true;
      if (avoided.has(crossing.to) || seen.has(crossing.to) || !reachable.has(crossing.to)) continue;
      seen.add(crossing.to);
      pending.push(crossing.to);
    }
  }
  return false;
}

async function buildFinding(taken: readonly Crossing[], last: Crossing, source: string, nodes: ReadonlyMap<string, PreparedNode>, run: Run): Promise<Finding> {
  const elements: ElementRef[] = [];
  const evidence: Finding['evidence'] = [];
  let foldedEdges = 0;
  const add = (crossing: Crossing): void => {
    const node = nodes.get(crossing.to);
    if (node !== undefined) elements.push(node.ref);
    evidence.push(crossing.edge.ref);
    if ('memberCount' in crossing.edge) foldedEdges += 1;
  };
  const own = nodes.get(source);
  if (own !== undefined) elements.push(own.ref);
  for (const [index, crossing] of taken.entries()) {
    if (index % BATCH === 0) await run.context.checkpoint();
    add(crossing);
  }
  add(last);
  const length = evidence.length;
  return { payload: { nodes: elements, length, foldedEdges }, evidence, counts: [{ name: 'length', count: { quality: 'exact', value: length, scope: 'input' } }] };
}

function pushLength(heap: number[], length: number): void {
  let at = heap.length;
  heap.push(length);
  while (at > 0) {
    const parent = (at - 1) >> 1;
    const above = heap[parent] ?? 0;
    if (above <= length) break;
    heap[at] = above;
    at = parent;
  }
  heap[at] = length;
}

function popLength(heap: number[]): number | undefined {
  const smallest = heap[0];
  const last = heap.pop();
  if (smallest === undefined || last === undefined || heap.length === 0) return smallest;
  let at = 0;
  for (;;) {
    let child = 2 * at + 1;
    if (child >= heap.length) break;
    if (child + 1 < heap.length && (heap[child + 1] ?? 0) < (heap[child] ?? 0)) child += 1;
    const next = heap[child] ?? 0;
    if (next >= last) break;
    heap[at] = next;
    at = child;
  }
  heap[at] = last;
  return smallest;
}

interface Search {
  readonly source: string;
  readonly target: string;
  readonly nodes: ReadonlyMap<string, PreparedNode>;
  readonly outgoing: Lists;
  readonly reachable: ReadonlySet<string>;
}

async function searchPaths(search: Search, run: Run): Promise<void> {
  const { source, target, nodes, outgoing, reachable } = search;
  const maxLength = run.context.limits.maxPathLength;
  const stack: { readonly node: string; next: number }[] = [{ node: source, next: 0 }];
  const onPath = new Set<string>([source]);
  const taken: Crossing[] = [];
  let unwound = 0;
  for (let top = stack[0]; top !== undefined; top = stack[stack.length - 1]) {
    const crossing = (outgoing.get(top.node) ?? [])[top.next];
    if (crossing === undefined) {
      stack.pop();
      onPath.delete(top.node);
      taken.pop();
      unwound += 1;
      if (unwound % BATCH === 0) await run.context.checkpoint();
      continue;
    }
    top.next += 1;
    if (!(await run.spend()) || onPath.has(crossing.to)) {
      if (run.stopped) return;
      continue;
    }
    const length = taken.length + 1;
    if (crossing.to === target) {
      if (!(await run.spend(length))) return;
      const finding = await buildFinding(taken, crossing, source, nodes, run);
      const bucket = run.found.get(length);
      if (bucket === undefined) {
        run.found.set(length, [finding]);
        pushLength(run.lengths, length);
      } else bucket.push(finding);
    } else if (reachable.has(crossing.to) && length >= maxLength) {
      if (run.cut) continue;
      const around = await continuesAround(crossing.to, onPath, target, outgoing, reachable, run);
      if (around === undefined) return;
      run.cut = around;
    } else if (reachable.has(crossing.to)) {
      stack.push({ node: crossing.to, next: 0 });
      onPath.add(crossing.to);
      taken.push(crossing);
    }
  }
}

/** The simple paths between two chosen elements, shortest first, each citing its edges; a branch cut by the path-length limit or a stop at the step limit makes the result partial. */
export const pathsBetween: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'paths_between',
  version: '1.0.0',
  settingsSchema: { type: 'object', properties: { from: ELEMENT_SCHEMA, to: ELEMENT_SCHEMA }, required: ['from', 'to'], additionalProperties: false },
  run: async (input, settings, context) => {
    const run = createRun(context);
    const source = elementKey(settings['from']);
    const target = elementKey(settings['to']);
    const held = await indexNodes(input.nodes, run);
    if (source === undefined || target === undefined || source === target || !held.has(source) || !held.has(target)) return finish(run);
    const lists = await indexEdges(input, run);
    if (lists === undefined) return finish(run);
    const reachable = await reachingTarget(target, lists.incoming, run);
    if (reachable === undefined || !reachable.has(source)) return finish(run);
    await searchPaths({ source, target, nodes: held, outgoing: lists.outgoing, reachable }, run);
    return finish(run);
  },
};
