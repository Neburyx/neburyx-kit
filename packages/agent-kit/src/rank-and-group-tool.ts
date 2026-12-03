import type { AnalysisResult, Citation, CountLabel, EvidenceRef, JsonObject, Projection, ToolResult } from '@neburyx-kit/contracts';
import {
  AnalysisRequestError,
  LOUVAIN_COMMUNITIES_NAME,
  LOUVAIN_COMMUNITIES_VERSION,
  betweennessCentrality,
  canonicalJson,
  degreeCentrality,
  pagerank,
  type AnalysisRunner,
} from '@neburyx-kit/graph-analysis';
import { z } from 'zod';
import type { ToolImplementation } from './tool-set.ts';

/** The tool's own key for its coverage citation. A host that checks answers remaps this citation and its coverage record to a unique `c<number>` key. */
export const RANK_AND_GROUP_COVERAGE_KEY = 'analysis-input';

export const MAX_RANKED = 100;
export const MAX_GROUPS = 25;
export const MAX_GROUP_MEMBERS = 20;

const COUNT_SCOPE = 'input';
const MEASURES = ['degree', 'betweenness', 'pagerank'] as const;
type Measure = (typeof MEASURES)[number];

const MEASURE_ALGORITHM: Readonly<Record<Measure, { readonly name: string; readonly version: string }>> = {
  degree: degreeCentrality,
  betweenness: betweennessCentrality,
  pagerank,
};

const text = { type: 'string' } as const;
const elementRef = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false } as const;
const exactCount = {
  type: 'object',
  properties: { quality: { type: 'string', enum: ['exact'] }, value: { type: 'integer', minimum: 0 }, scope: { type: 'string', enum: [COUNT_SCOPE] } },
  required: ['quality', 'value', 'scope'],
  additionalProperties: false,
} as const;
const unknownCount = {
  type: 'object',
  properties: { quality: { type: 'string', enum: ['unknown'] }, scope: { type: 'string', enum: [COUNT_SCOPE] } },
  required: ['quality', 'scope'],
  additionalProperties: false,
} as const;
const partCount = { anyOf: [exactCount, unknownCount] } as const;

export const rankAndGroupDescriptor = {
  name: 'rank_and_group',
  version: '1.0.0',
  kind: 'analysis',
  costClass: 'high',
  inputSchema: {
    type: 'object',
    properties: {
      measure: { type: 'string', enum: [...MEASURES] },
      top: { type: 'integer', minimum: 1, maximum: MAX_RANKED },
      seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
      resolution: { type: 'number', minimum: 0.1, maximum: 10 },
    },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      measure: { type: 'string', enum: [...MEASURES] },
      ranking: {
        type: 'array',
        items: {
          type: 'object',
          properties: { node: elementRef, rank: { type: 'integer', minimum: 1 }, score: { type: 'number' }, group: { anyOf: [text, { type: 'null' }] } },
          required: ['node', 'rank', 'score', 'group'],
          additionalProperties: false,
        },
      },
      groups: {
        type: 'array',
        items: {
          type: 'object',
          properties: { id: text, size: { type: 'integer', minimum: 2 }, members: { type: 'array', items: elementRef } },
          required: ['id', 'size', 'members'],
          additionalProperties: false,
        },
      },
      rankingDone: { type: 'boolean' },
      groupsDone: { type: 'boolean' },
      nodeCount: exactCount,
      rankedCount: partCount,
      groupCount: partCount,
    },
    required: ['measure', 'ranking', 'groups', 'rankingDone', 'groupsDone', 'nodeCount', 'rankedCount', 'groupCount'],
    additionalProperties: false,
  },
} as const;

const inputSchema = z.strictObject({
  measure: z.enum(MEASURES).optional(),
  top: z.number().int().min(1).max(MAX_RANKED).optional(),
  seed: z.number().int().min(0).max(4294967295).optional(),
  resolution: z.number().min(0.1).max(10).optional(),
});

export interface RankAndGroupToolOptions {
  readonly runner: AnalysisRunner;
  /** The subgraph to analyse: already retrieved by the host, bounded, of one source, through the host's own gate. The model never supplies it. */
  readonly projection: () => Projection | Promise<Projection>;
  readonly signal?: AbortSignal;
}

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const objects = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);

interface Part {
  readonly result: AnalysisResult | null;
  /** The code that stopped it, or null when it completed or never ran to a result. */
  readonly stopped: string | null;
  readonly done: boolean;
}

const partOf = (result: AnalysisResult): Part => {
  const { completion } = result;
  if (completion.status === 'complete') return { result, stopped: null, done: true };
  return { result, stopped: completion.status === 'refused' ? completion.code : (completion.notDone[0]?.code ?? 'incomplete'), done: false };
};

/**
 * The `rank_and_group` tool: the most central nodes of the host's subgraph, each with the community it belongs to. It runs one centrality measure and Louvain community
 * detection over the same projection at the same time, so the model asks one question and gets one answer. Where a limit or the deadline stops one part, the other
 * part's results are still returned, with the part that was not done named; where both are stopped it refuses.
 */
export function createRankAndGroupTool(options: RankAndGroupToolOptions): ToolImplementation {
  return {
    descriptor: rankAndGroupDescriptor,
    description: 'Ranks the most central nodes among the retrieved elements by one measure (degree, betweenness or pagerank) and groups the nodes into communities, naming for each ranked node the community it is in. Use it to find who matters most and which tightly connected clusters they sit in.',
    schema: inputSchema,
    run: async (args): Promise<ToolResult> => {
      const measure: Measure = MEASURES.find((name) => name === args['measure']) ?? 'pagerank';
      const top = typeof args['top'] === 'number' ? args['top'] : 10;
      const communitySettings = { ...(typeof args['seed'] === 'number' ? { seed: args['seed'] } : {}), ...(typeof args['resolution'] === 'number' ? { resolution: args['resolution'] } : {}) };
      const projection = await options.projection();
      const signal = options.signal === undefined ? {} : { signal: options.signal };
      const algorithm = MEASURE_ALGORITHM[measure];
      const [ranked, grouped] = await Promise.allSettled([
        options.runner.run({ algorithm: algorithm.name, version: algorithm.version, settings: { top }, projection, ...signal }),
        options.runner.run({ algorithm: LOUVAIN_COMMUNITIES_NAME, version: LOUVAIN_COMMUNITIES_VERSION, settings: communitySettings, projection, ...signal }),
      ]);
      for (const outcome of [ranked, grouped]) {
        if (outcome.status === 'rejected' && !(outcome.reason instanceof AnalysisRequestError)) throw outcome.reason;
      }
      for (const outcome of [ranked, grouped]) {
        if (outcome.status === 'rejected') return { status: 'failed', code: (outcome.reason as AnalysisRequestError).code };
      }
      if (ranked.status !== 'fulfilled' || grouped.status !== 'fulfilled') return { status: 'failed', code: 'unknown' };
      const rankPart = partOf(ranked.value);
      const groupPart = partOf(grouped.value);
      if (rankPart.stopped === 'cancelled' || groupPart.stopped === 'cancelled') return { status: 'refused', code: 'cancelled' };
      if (options.signal?.aborted === true) return { status: 'refused', code: 'cancelled' };
      if (!rankPart.done && !groupPart.done) return { status: 'refused', code: rankPart.stopped ?? 'incomplete' };

      const groups = groupPart.done ? groupsOf(grouped.value) : [];
      const groupOf = new Map<string, string>();
      for (const group of groups) for (const member of group.members) groupOf.set(canonicalJson(member), group.id);
      const rows = rankPart.done ? rowsOf(ranked.value, top) : [];
      const ranking = rows.map((row) => ({ ...row, group: groupOf.get(canonicalJson(row.node)) ?? null }));

      const exact = (value: number): CountLabel => ({ quality: 'exact', value, scope: COUNT_SCOPE });
      const unknown: CountLabel = { quality: 'unknown', scope: COUNT_SCOPE };
      const output = {
        measure,
        ranking,
        groups: groups.slice(0, MAX_GROUPS).map((group) => ({ id: group.id, size: group.size, members: group.members.slice(0, MAX_GROUP_MEMBERS) })),
        rankingDone: rankPart.done,
        groupsDone: groupPart.done,
        nodeCount: exact(nodesOf(rankPart.done ? ranked.value : grouped.value) ?? projection.nodes.length),
        rankedCount: rankPart.done ? exact(ranking.length) : unknown,
        groupCount: groupPart.done ? exact(groups.length) : unknown,
      };

      const seen = new Set<string>();
      const citations: Citation[] = [];
      for (const part of [rankPart, groupPart]) {
        if (!part.done || part.result === null) continue;
        for (const finding of part.result.findings) {
          for (const ref of finding.evidence) cite(ref, seen, citations);
        }
      }
      citations.push({ kind: 'coverage', key: RANK_AND_GROUP_COVERAGE_KEY });
      const coverage = (rankPart.done ? ranked.value : grouped.value).input;
      if (rankPart.done && groupPart.done) return { status: 'ok', output, citations, coverage };
      return { status: 'partial', output, citations, coverage, omitted: [{ code: (rankPart.done ? groupPart.stopped : rankPart.stopped) ?? 'incomplete' }] };
    },
  };
}

function cite(ref: EvidenceRef, seen: Set<string>, citations: Citation[]): void {
  const key = canonicalJson(ref);
  if (seen.has(key)) return;
  seen.add(key);
  citations.push({ kind: 'element', ref });
}

/** The number of nodes the run counted, which a run with no counted edge does not state. */
function nodesOf(result: AnalysisResult): number | undefined {
  const counted = result.findings[0]?.counts.find((entry) => entry.name === 'nodes')?.count;
  return counted?.quality === 'exact' ? counted.value : undefined;
}

interface Row {
  readonly node: JsonObject;
  readonly rank: number;
  readonly score: number;
}

function rowsOf(result: AnalysisResult, top: number): Row[] {
  const payload = result.findings[0]?.payload;
  if (payload === undefined) return [];
  return objects(payload['ranking'])
    .flatMap((row) => (isObject(row['node']) && typeof row['rank'] === 'number' && typeof row['score'] === 'number' ? [{ node: row['node'], rank: row['rank'], score: row['score'] }] : []))
    .slice(0, top);
}

interface Group {
  readonly id: string;
  readonly size: number;
  readonly members: JsonObject[];
}

function groupsOf(result: AnalysisResult): Group[] {
  return result.findings.flatMap((finding) => {
    const { payload } = finding;
    if (typeof payload['community'] !== 'string' || typeof payload['size'] !== 'number') return [];
    return [{ id: payload['community'], size: payload['size'], members: objects(payload['members']) }];
  });
}
