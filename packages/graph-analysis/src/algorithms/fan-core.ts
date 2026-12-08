import { MAX_COUNT_VALUE, type CountLabel, type ElementRef, type Finding, type JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmContext, AlgorithmOutput, AnalysisInput, PreparedEdge } from '../algorithm.ts';
import { exactCount, sumCounts } from '../counts.ts';
import { elementKey } from '../prepare.ts';

export const FAN_DIRECTIONS = ['in', 'out', 'both'] as const;
export type FanDirection = (typeof FAN_DIRECTIONS)[number];
export type FanStatus = 'fan' | 'undetermined';

export interface FanSettings {
  readonly minLinks: number;
  readonly direction: FanDirection;
  readonly linkRole?: string;
}

const BATCH = 1_024;

interface Part {
  readonly edge: PreparedEdge;
  readonly label: CountLabel;
  readonly other: ElementRef;
}

type Side = 'in' | 'out';
interface Bucket {
  readonly node: ElementRef;
  readonly in: Part[];
  readonly out: Part[];
}

/** Reads the shared settings; the schema has already checked their shape, so a missing key takes its default. */
export function readFanSettings(settings: JsonObject): FanSettings {
  const direction = settings['direction'];
  const role = settings['linkRole'];
  return {
    minLinks: typeof settings['minLinks'] === 'number' ? settings['minLinks'] : 1,
    direction: direction === 'in' || direction === 'out' ? direction : 'both',
    ...(typeof role === 'string' ? { linkRole: role } : {}),
  };
}

/** What one edge adds to the count of a node: a label of relationships, or none. */
export type PartOf = (edge: PreparedEdge, context: AlgorithmContext) => CountLabel | undefined;

const certainLink = (edge: PreparedEdge, label: CountLabel): boolean => {
  if (!('memberData' in edge)) return true;
  return (label.quality === 'exact' || label.quality === 'lowerBound') && label.value >= 1;
};

const byKey = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

type Bucketing = { readonly buckets: Map<string, Bucket> } | { readonly stoppedAt: number };

/** The first pass: one step and checkpoint per edge, putting each link under the node it counts for. A stop gives the number of edges not examined. */
async function bucketEdges(input: AnalysisInput, settings: FanSettings, context: AlgorithmContext, partOf: PartOf): Promise<Bucketing> {
  const wanted: Side[] = settings.direction === 'both' ? ['in', 'out'] : [settings.direction];
  const buckets = new Map<string, Bucket>();
  const bucketOf = (node: ElementRef): Bucket => {
    const key = elementKey(node);
    const found = buckets.get(key);
    if (found !== undefined) return found;
    const created: Bucket = { node, in: [], out: [] };
    buckets.set(key, created);
    return created;
  };
  for (const [index, edge] of input.edges.entries()) {
    await context.checkpoint();
    if (!context.step()) return { stoppedAt: input.edges.length - index };
    if (edge.direction !== 'directed') continue;
    if (settings.linkRole !== undefined && edge.role !== settings.linkRole) continue;
    const label = partOf(edge, context);
    if (label === undefined) continue;
    if (wanted.includes('in')) bucketOf(edge.to).in.push({ edge, label, other: edge.from });
    if (wanted.includes('out')) bucketOf(edge.from).out.push({ edge, label, other: edge.to });
  }
  return { buckets };
}

/** The finding of one node in one direction, or none; false when the step limit stopped it part way. */
async function finalizeNode(bucket: Bucket, side: Side, minLinks: number, context: AlgorithmContext): Promise<Finding | undefined | false> {
  const parts = bucket[side];
  let sum: CountLabel = exactCount(0, 'members');
  let floor = 0;
  const evidence: Finding['evidence'] = [];
  const certain = new Map<string, ElementRef>();
  const uncertain = new Set<string>();
  for (let from = 0; from < parts.length; from += BATCH) {
    await context.checkpoint();
    const batch = parts.slice(from, from + BATCH);
    if (!context.step(batch.length)) return false;
    sum = sumCounts('members', [sum, ...batch.map((part) => part.label)]);
    for (const part of batch) {
      if (part.label.quality === 'exact' || part.label.quality === 'lowerBound') floor = Math.min(MAX_COUNT_VALUE, floor + part.label.value);
      evidence.push(part.edge.ref);
      const key = elementKey(part.other);
      if (certainLink(part.edge, part.label)) certain.set(key, part.other);
      else uncertain.add(key);
    }
  }
  const label: CountLabel = sum.quality === 'unknown' ? { quality: 'lowerBound', value: floor, scope: 'members' } : sum;
  const status = statusOf(label, minLinks);
  if (status === undefined) return undefined;
  const exactCounterparts = [...uncertain].every((key) => certain.has(key));
  const counterparts: CountLabel = exactCounterparts ? exactCount(certain.size, 'input') : { quality: 'lowerBound', value: certain.size, scope: 'input' };
  const named = [...certain.keys()].sort(byKey).flatMap((key) => {
    const other = certain.get(key);
    return other === undefined ? [] : [{ sourceId: other.sourceId, entityType: other.entityType, stableId: other.stableId }];
  });
  return {
    payload: { node: { sourceId: bucket.node.sourceId, entityType: bucket.node.entityType, stableId: bucket.node.stableId }, direction: side, status, counterparts: named },
    evidence,
    counts: [
      { name: 'links', count: label },
      { name: 'counterparts', count: counterparts },
    ],
  };
}

/**
 * Finds the nodes with at least `minLinks` links in a direction. An edge is a link when it is directed and has the role the settings name; `partOf`
 * says how many relationships it stands for, or none. The first pass counts one step per edge; the second finalizes each node that has links in batches,
 * each with its own step and checkpoint. A stop in the first pass gives no findings, a stop in the second the findings already finished.
 */
export async function findFans(input: AnalysisInput, settings: FanSettings, context: AlgorithmContext, partOf: PartOf): Promise<AlgorithmOutput> {
  const bucketing = await bucketEdges(input, settings, context, partOf);
  if ('stoppedAt' in bucketing) return { findings: [], usable: false, notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: bucketing.stoppedAt, scope: 'input' } }] };
  const { buckets } = bucketing;
  const nodeKeys = [...buckets.keys()].sort(byKey);
  const findings: Finding[] = [];
  for (const [position, nodeKey] of nodeKeys.entries()) {
    const bucket = buckets.get(nodeKey);
    if (bucket === undefined) continue;
    for (const side of ['in', 'out'] as const) {
      if (bucket[side].length === 0) continue;
      const finding = await finalizeNode(bucket, side, settings.minLinks, context);
      if (finding === false) return { findings, notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: nodeKeys.length - position, scope: 'input' } }] };
      if (finding !== undefined) findings.push(finding);
    }
  }
  return { findings };
}

function statusOf(label: CountLabel, minLinks: number): FanStatus | undefined {
  if (label.quality === 'unknown') return undefined;
  if (label.value >= minLinks) return 'fan';
  return label.quality === 'lowerBound' ? 'undetermined' : undefined;
}
