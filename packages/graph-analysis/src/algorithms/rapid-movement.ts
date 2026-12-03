import { AMOUNT_PATTERN, INSTANT_PATTERN, UNIT_PATTERN, compareDateTimes, type ElementRef, type Finding, type JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmContext, AlgorithmOutput, AnalysisInput, CooperativeAlgorithm, PreparedEdge } from '../algorithm.ts';
import { exactCount } from '../counts.ts';
import { elementKey } from '../prepare.ts';
import { type Decimal, atScale, epochNanoseconds, formatDecimal, parseDecimal, secondsToNanoseconds } from './exact-values.ts';
import { lastOfEachKey, readWindow } from './window.ts';

export const RAPID_MOVEMENT_NAME = 'rapid_movement';
/** One year in seconds: a starting figure, since a longer delay between value coming in and leaving is not rapid. */
export const MAX_DELAY_SECONDS = 31_536_000;
const BATCH = 1_024;

export const rapidMovementSettingsSchema: JsonObject = {
  type: 'object',
  properties: {
    maxDelaySeconds: { type: 'integer', minimum: 0, maximum: MAX_DELAY_SECONDS },
    minAmount: { type: 'object', properties: { value: { type: 'string', pattern: AMOUNT_PATTERN }, unit: { type: 'string', pattern: UNIT_PATTERN } }, required: ['value', 'unit'], additionalProperties: false },
    linkRole: { type: 'string', minLength: 1 },
    windowStart: { type: 'string', pattern: INSTANT_PATTERN },
    windowEnd: { type: 'string', pattern: INSTANT_PATTERN },
  },
  required: ['maxDelaySeconds'],
  anyOf: [{ required: ['windowStart'] }, { required: ['windowEnd'] }],
  additionalProperties: false,
};

/** One end of a value movement at a node: the edge, when it happened and how much of one unit it moved. */
interface Leg {
  readonly edge: PreparedEdge;
  readonly at: bigint;
  readonly amount: Decimal;
}

interface Group {
  readonly node: ElementRef;
  readonly unit: string;
  readonly inflows: Leg[];
  readonly outflows: Leg[];
}

const byKey = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const byTimeThenKey = (left: Leg, right: Leg): number => (left.at < right.at ? -1 : left.at > right.at ? 1 : byKey(left.edge.id, right.edge.id));

interface MinAmount {
  readonly unit: string;
  readonly value: Decimal;
}

function readMinAmount(settings: JsonObject): MinAmount | undefined {
  const minAmount = settings['minAmount'];
  if (typeof minAmount !== 'object' || minAmount === null || Array.isArray(minAmount)) return undefined;
  const { value, unit } = minAmount;
  return typeof value === 'string' && typeof unit === 'string' ? { unit, value: parseDecimal(value) } : undefined;
}

type Collected = { readonly groups: Map<string, Group> } | { readonly stoppedAt: number };

/** The first pass: one step and checkpoint per edge, putting each value movement under the nodes and unit it concerns. */
async function collect(edges: readonly PreparedEdge[], window: { start?: string; end?: string }, role: string | undefined, context: AlgorithmContext): Promise<Collected> {
  const groups = new Map<string, Group>();
  const groupOf = (node: ElementRef, unit: string): Group => {
    const key = `${elementKey(node)}\u0000${unit}`;
    const found = groups.get(key);
    if (found !== undefined) return found;
    const created: Group = { node, unit, inflows: [], outflows: [] };
    groups.set(key, created);
    return created;
  };
  for (const [index, edge] of edges.entries()) {
    await context.checkpoint();
    if (!context.step()) return { stoppedAt: edges.length - index };
    if (edge.direction !== 'directed' || 'memberCount' in edge || edge.amount === undefined) continue;
    if (role !== undefined && edge.role !== role) continue;
    if (elementKey(edge.from) === elementKey(edge.to)) continue;
    const span = context.read.time(edge);
    if (span === undefined) continue;
    if (window.start !== undefined && compareDateTimes(span.first, window.start) < 0) continue;
    if (window.end !== undefined && compareDateTimes(span.first, window.end) > 0) continue;
    const leg: Leg = { edge, at: epochNanoseconds(span.first), amount: parseDecimal(edge.amount.value) };
    groupOf(edge.to, edge.amount.unit).inflows.push(leg);
    groupOf(edge.from, edge.amount.unit).outflows.push(leg);
  }
  return { groups };
}

/** Counts the work of a walk in batches: a step and a checkpoint for each `BATCH` legs visited; false once the step limit stops it. */
function createWork(context: AlgorithmContext) {
  let pending = 0;
  const flush = async (): Promise<boolean> => {
    if (pending === 0) return true;
    await context.checkpoint();
    const amount = pending;
    pending = 0;
    return context.step(amount);
  };
  return {
    flush,
    visit: async (): Promise<boolean> => {
      pending += 1;
      return pending < BATCH ? true : flush();
    },
  };
}

interface Matched {
  readonly moved: bigint;
  readonly scale: number;
  readonly takenFrom: Set<Leg>;
  readonly tookInto: Set<Leg>;
}

/** First in, first out: each outflow takes, from the inflows at or before its time and not more than `delay` earlier, the earliest first. False when the step limit stops it. */
async function match(group: Group, delay: bigint, context: AlgorithmContext): Promise<Matched | false> {
  const scale = Math.max(0, ...[...group.inflows, ...group.outflows].map((leg) => leg.amount.scale));
  const inflows = [...group.inflows].sort(byTimeThenKey);
  const outflows = [...group.outflows].sort(byTimeThenKey);
  const remaining = new Map<Leg, bigint>(inflows.map((leg) => [leg, atScale(leg.amount, scale)]));
  const work = createWork(context);
  const takenFrom = new Set<Leg>();
  const tookInto = new Set<Leg>();
  const active: Leg[] = [];
  let moved = 0n;
  let next = 0;
  let front = 0;
  for (const outflow of outflows) {
    if (!(await work.visit())) return false;
    for (let candidate = inflows[next]; candidate !== undefined && candidate.at <= outflow.at; candidate = inflows[next]) {
      active.push(candidate);
      next += 1;
      if (!(await work.visit())) return false;
    }
    for (let head = active[front]; head !== undefined && (head.at + delay < outflow.at || remaining.get(head) === 0n); head = active[front]) front += 1;
    let wanted = atScale(outflow.amount, scale);
    for (let index = front; wanted > 0n; index += 1) {
      const inflow = active[index];
      if (inflow === undefined) break;
      const available = remaining.get(inflow) ?? 0n;
      if (available === 0n) continue;
      const taken = available < wanted ? available : wanted;
      remaining.set(inflow, available - taken);
      wanted -= taken;
      moved += taken;
      takenFrom.add(inflow);
      tookInto.add(outflow);
    }
  }
  return (await work.flush()) ? { moved, scale, takenFrom, tookInto } : false;
}

function toFinding(group: Group, matched: Matched): Finding {
  const evidence = [...matched.takenFrom, ...matched.tookInto].sort((left, right) => byKey(left.edge.id, right.edge.id)).map((leg) => leg.edge.ref);
  const value = formatDecimal(matched.moved, matched.scale);
  return {
    payload: { node: { sourceId: group.node.sourceId, entityType: group.node.entityType, stableId: group.node.stableId }, unit: group.unit, moved: { value, unit: group.unit } },
    evidence,
    counts: [
      { name: 'inLinks', count: exactCount(matched.takenFrom.size, 'members') },
      { name: 'outLinks', count: exactCount(matched.tookInto.size, 'members') },
    ],
  };
}

async function run(input: AnalysisInput, settings: JsonObject, context: AlgorithmContext): Promise<AlgorithmOutput> {
  const window = readWindow(settings);
  if (window.start !== undefined && window.end !== undefined && compareDateTimes(window.start, window.end) > 0) return { findings: [] };
  const delay = secondsToNanoseconds(typeof settings['maxDelaySeconds'] === 'number' ? settings['maxDelaySeconds'] : 0);
  const role = typeof settings['linkRole'] === 'string' ? settings['linkRole'] : undefined;
  const minAmount = readMinAmount(settings);
  const collected = await collect(lastOfEachKey(input.edges), window, role, context);
  if ('stoppedAt' in collected) return { findings: [], usable: false, notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: collected.stoppedAt, scope: 'input' } }] };
  const keys = [...collected.groups].filter(([, group]) => group.inflows.length > 0 && group.outflows.length > 0).map(([key]) => key).sort(byKey);
  const findings: Finding[] = [];
  for (const [position, key] of keys.entries()) {
    const group = collected.groups.get(key);
    if (group === undefined) continue;
    const matched = await match(group, delay, context);
    if (matched === false) return { findings, notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: keys.length - position, scope: 'input' } }] };
    if (matched.moved === 0n) continue;
    if (minAmount !== undefined && minAmount.unit === group.unit) {
      const scale = Math.max(matched.scale, minAmount.value.scale);
      if (matched.moved * 10n ** BigInt(scale - matched.scale) < atScale(minAmount.value, scale)) continue;
    }
    findings.push(toFinding(group, matched));
  }
  return { findings };
}

/**
 * Finds the nodes through which value of one unit passes soon after it came in: each outflow takes, first in first out, from the inflows that came in
 * at most `maxDelaySeconds` before it. A link counts only with an amount and a time inside the window; units are never added or converted across. A
 * folded edge counts through its listed members, so the runner is asked for them.
 */
export const rapidMovement: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: RAPID_MOVEMENT_NAME,
  version: '1.0.0',
  settingsSchema: rapidMovementSettingsSchema,
  needsMemberData: true,
  run,
};
