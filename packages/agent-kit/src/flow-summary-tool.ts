import {
  AMOUNT_PATTERN, INSTANT_PATTERN, MAX_COUNT_VALUE, UNIT_PATTERN, compareDateTimes, isValidInstant,
  type AnalysisResult, type Citation, type CountLabel, type Finding, type JsonObject, type Projection, type ToolResult,
} from '@neburyx-kit/contracts';
import { AnalysisRequestError, FAN_IN_OUT_WINDOWED_NAME, RAPID_MOVEMENT_NAME, MAX_DELAY_SECONDS, canonicalJson, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import type { ToolImplementation } from './tool-set.ts';

/** The tool's own key for its coverage citation. A host that checks answers remaps this citation and its coverage record to a unique `c<number>` key. */
export const FLOW_SUMMARY_COVERAGE_KEY = 'analysis-input';

const FAN_VERSION = '1.1.0';
const MOVEMENT_VERSION = '1.0.0';
const INVALID_SETTINGS = 'invalid-settings';

const text = { type: 'string' } as const;
const element = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false } as const;
const amount = { type: 'object', properties: { value: { type: 'string', pattern: AMOUNT_PATTERN }, unit: { type: 'string', pattern: UNIT_PATTERN } }, required: ['value', 'unit'], additionalProperties: false } as const;
const countLabel = {
  type: 'object',
  properties: { quality: { type: 'string', enum: ['exact', 'estimated', 'lowerBound', 'unknown'] }, value: { type: 'integer', minimum: 0 }, scope: text },
  required: ['quality', 'scope'],
  additionalProperties: false,
} as const;
const counts = { type: 'array', items: { type: 'object', properties: { name: text, count: countLabel }, required: ['name', 'count'], additionalProperties: false } } as const;
const fan = (direction: string) => ({
  type: 'object',
  properties: { node: element, direction: { type: 'string', enum: [direction] }, status: { type: 'string', enum: ['fan', 'undetermined'] }, counterparts: { type: 'array', items: element }, counts },
  required: ['node', 'direction', 'status', 'counterparts', 'counts'],
  additionalProperties: false,
}) as const;
const movement = { type: 'object', properties: { node: element, unit: text, moved: amount, counts }, required: ['node', 'unit', 'moved', 'counts'], additionalProperties: false } as const;
const skipped = { type: 'array', items: { type: 'object', properties: { code: text, count: countLabel }, required: ['code', 'count'], additionalProperties: false } } as const;

export const flowSummaryDescriptor = {
  name: 'flow_summary',
  version: '1.1.0',
  kind: 'analysis',
  costClass: 'medium',
  inputSchema: {
    type: 'object',
    properties: {
      windowStart: { type: 'string', pattern: INSTANT_PATTERN },
      windowEnd: { type: 'string', pattern: INSTANT_PATTERN },
      minLinks: { type: 'integer', minimum: 1, maximum: MAX_COUNT_VALUE },
      maxDelaySeconds: { type: 'integer', minimum: 0, maximum: MAX_DELAY_SECONDS },
      minAmount: amount,
      linkRole: { type: 'string', minLength: 1 },
    },
    required: ['minLinks', 'maxDelaySeconds'],
    anyOf: [{ required: ['windowStart'] }, { required: ['windowEnd'] }],
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      fanIn: { type: 'array', items: fan('in') },
      fanOut: { type: 'array', items: fan('out') },
      rapidMovement: { type: 'array', items: movement },
      skipped: { type: 'object', properties: { fan: skipped, rapidMovement: skipped }, required: ['fan'], additionalProperties: false },
    },
    required: ['fanIn', 'fanOut', 'rapidMovement', 'skipped'],
    additionalProperties: false,
  },
} as const;

const inputSchema = z.strictObject({
  windowStart: z.string().regex(new RegExp(INSTANT_PATTERN)).optional(),
  windowEnd: z.string().regex(new RegExp(INSTANT_PATTERN)).optional(),
  minLinks: z.number().int().min(1).max(MAX_COUNT_VALUE),
  maxDelaySeconds: z.number().int().min(0).max(MAX_DELAY_SECONDS),
  minAmount: z.strictObject({ value: z.string().regex(new RegExp(AMOUNT_PATTERN)), unit: z.string().regex(new RegExp(UNIT_PATTERN)) }).optional(),
  linkRole: z.string().min(1).optional(),
}).refine((args) => args.windowStart !== undefined || args.windowEnd !== undefined, { message: 'a window has a start, an end or both', path: ['windowStart'] });

export interface FlowSummaryToolOptions {
  /** A runner whose registry holds `fanInOutWindowed` and `rapidMovement`; without one of them the result is `failed` with `unknown-algorithm`. */
  readonly runner: AnalysisRunner;
  /** The subgraph to summarize: already retrieved, bounded, of one source, through the host's own gate. Called once; both runs use its result. The model never supplies it. */
  readonly projection: () => Projection | Promise<Projection>;
  readonly signal?: AbortSignal;
  /** Milliseconds from any fixed point. The host passes the clock it gave the runner, since the tool shares the runner's deadline between its two runs. Default: the system clock. */
  readonly clock?: () => number;
}

const failed = (code: string): ToolResult => ({ status: 'failed', code });
const cancelled = (): ToolResult => ({ status: 'refused', code: 'cancelled' });

function optionalSettings(args: Readonly<Record<string, unknown>>): JsonObject {
  const settings: JsonObject = {};
  if (typeof args['linkRole'] === 'string') settings['linkRole'] = args['linkRole'];
  if (typeof args['windowStart'] === 'string') settings['windowStart'] = args['windowStart'];
  if (typeof args['windowEnd'] === 'string') settings['windowEnd'] = args['windowEnd'];
  return settings;
}

function fanSettings(args: Readonly<Record<string, unknown>>): JsonObject {
  return { ...optionalSettings(args), minLinks: Number(args['minLinks']), direction: 'both' };
}

function movementSettings(args: Readonly<Record<string, unknown>>): JsonObject {
  const settings: JsonObject = { ...optionalSettings(args), maxDelaySeconds: Number(args['maxDelaySeconds']) };
  const minAmount = args['minAmount'];
  if (typeof minAmount === 'object' && minAmount !== null && 'value' in minAmount && 'unit' in minAmount) settings['minAmount'] = { value: String(minAmount.value), unit: String(minAmount.unit) };
  return settings;
}

/** The deadline the run was given, in milliseconds; the runner always records it, and zero here would only ever make the second run be left out. */
function deadlineOf(result: AnalysisResult): number {
  const limits = result.settings.limits;
  return typeof limits === 'object' && limits !== null && 'deadlineMs' in limits && typeof limits.deadlineMs === 'number' ? limits.deadlineMs : 0;
}

function isReversed(args: Readonly<Record<string, unknown>>): boolean {
  const start = args['windowStart'];
  const end = args['windowEnd'];
  return typeof start === 'string' && typeof end === 'string' && isValidInstant(start) && isValidInstant(end) && compareDateTimes(start, end) > 0;
}

const entry = (finding: Finding): JsonObject => ({ ...finding.payload, counts: finding.counts.map((one) => ({ name: one.name, count: one.count })) });

function omittedOf(prefix: string, result: AnalysisResult): { code: string; count?: CountLabel }[] {
  if (result.completion.status === 'refused') return [{ code: `${prefix}-${result.completion.code}` }];
  if (result.completion.status === 'complete') return [];
  return result.completion.notDone.map((stopped) => ({ code: `${prefix}-${stopped.code}`, ...(stopped.count === undefined ? {} : { count: stopped.count }) }));
}

function citationsOf(findings: readonly Finding[]): Citation[] {
  const seen = new Set<string>();
  const citations: Citation[] = [];
  for (const finding of findings) {
    for (const ref of finding.evidence) {
      const key = canonicalJson(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({ kind: 'element', ref });
    }
  }
  citations.push({ kind: 'coverage', key: FLOW_SUMMARY_COVERAGE_KEY });
  return citations;
}

const skippedOf = (result: AnalysisResult) => result.skipped.map((one) => ({ code: one.code, count: one.count }));

function summaryResult(fanResult: AnalysisResult, movementResult: AnalysisResult | undefined, omitted: readonly { code: string; count?: CountLabel }[]): ToolResult {
  const fanFindings = fanResult.findings;
  const movementFindings = movementResult?.findings ?? [];
  const direction = (side: string) => fanFindings.filter((finding) => finding.payload['direction'] === side).map(entry);
  const output = {
    fanIn: direction('in'),
    fanOut: direction('out'),
    rapidMovement: movementFindings.map(entry),
    skipped: { fan: skippedOf(fanResult), ...(movementResult === undefined ? {} : { rapidMovement: skippedOf(movementResult) }) },
  };
  const citations = citationsOf([...fanFindings, ...movementFindings]);
  if (omitted.length > 0) return { status: 'partial', output, citations, coverage: fanResult.input, omitted: [...omitted] };
  return { status: 'ok', output, citations, coverage: fanResult.input };
}

/**
 * The `flow_summary` tool: where value gathers (fan-in), spreads (fan-out) or only passes through (rapid movement) among the host's retrieved elements in a time window.
 * Its inputs are the window, the least number of links, the longest delay and, optionally, a least amount of one unit and a link role; the projection is the host's.
 * It runs the windowed fan algorithm and then the rapid movement algorithm on the one projection, and reports a run that was cut short as `omitted`, never as a whole summary.
 */
export function createFlowSummaryTool(options: FlowSummaryToolOptions): ToolImplementation {
  const clock = options.clock ?? ((): number => performance.now());
  const aborted = (): boolean => options.signal?.aborted === true;
  const request = (algorithm: string, version: string, settings: JsonObject, projection: Projection, limits?: JsonObject) => ({
    algorithm, version, settings, projection, ...(limits === undefined ? {} : { limits }), ...(options.signal === undefined ? {} : { signal: options.signal }),
  });

  async function runBoth(args: Readonly<Record<string, unknown>>): Promise<ToolResult> {
    const projection = await options.projection();
    const startedAt = clock();
    const fanResult = await options.runner.run(request(FAN_IN_OUT_WINDOWED_NAME, FAN_VERSION, fanSettings(args), projection));
    if (fanResult.completion.status === 'refused') return { status: 'refused', code: fanResult.completion.code };
    const omitted = omittedOf('fan', fanResult);
    if (aborted()) return cancelled();
    const remaining = Math.floor(deadlineOf(fanResult) - (clock() - startedAt));
    if (remaining < 1) return summaryResult(fanResult, undefined, [...omitted, { code: 'rapid-movement-deadline' }]);
    const movementResult = await options.runner.run(request(RAPID_MOVEMENT_NAME, MOVEMENT_VERSION, movementSettings(args), projection, { deadlineMs: remaining }));
    if (movementResult.completion.status === 'refused' && movementResult.completion.code === 'cancelled') return cancelled();
    return summaryResult(fanResult, movementResult, [...omitted, ...omittedOf('rapid-movement', movementResult)]);
  }

  return {
    descriptor: flowSummaryDescriptor,
    description: 'Summarizes how value moves among the retrieved elements inside a time window: elements that receive from many (fan-in), elements that send to many (fan-out), and elements that pass value on soon after receiving it (rapid movement), each with the relationships it rests on. Amounts are never added across units, and a least amount filters one unit only.',
    schema: inputSchema,
    run: async (args): Promise<ToolResult> => {
      if (aborted()) return cancelled();
      if (isReversed(args)) return failed(INVALID_SETTINGS);
      try {
        return await runBoth(args);
      } catch (error) {
        if (error instanceof AnalysisRequestError) return failed(error.code);
        throw error;
      }
    },
  };
}
