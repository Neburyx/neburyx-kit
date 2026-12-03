import type { Citation, CountLabel, Projection, ToolResult } from '@neburyx-kit/contracts';
import { AnalysisRequestError, FIND_CYCLES_NAME, FIND_CYCLES_VERSION, canonicalJson, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { z } from 'zod';
import type { ToolImplementation } from './tool-set.ts';

/** The tool's own key for its coverage citation. A host that checks answers remaps this citation and its coverage record to a unique `c<number>` key. */
export const FIND_CYCLES_COVERAGE_KEY = 'analysis-input';

export const MAX_CYCLE_LENGTH = 8;

const COUNT_SCOPE = 'input';

const text = { type: 'string' } as const;
const elementRef = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false } as const;
const form = (name: string) => ({ type: 'string', enum: [name] }) as const;
const storedRef = { type: 'object', properties: { form: form('stored'), sourceId: text, type: text, from: text, to: text, stableId: text }, required: ['form', 'sourceId', 'type', 'from', 'to', 'stableId'], additionalProperties: false } as const;
const aggregateRef = { type: 'object', properties: { form: form('aggregate'), sourceId: text, type: text, from: elementRef, to: elementRef }, required: ['form', 'sourceId', 'type', 'from', 'to'], additionalProperties: false } as const;
const derivedRef = {
  type: 'object',
  properties: { form: form('derived'), sourceId: text, ruleId: text, ruleVersion: { type: 'integer', minimum: 0 }, from: elementRef, to: elementRef, supporting: { type: 'array', items: { anyOf: [storedRef, aggregateRef] } } },
  required: ['form', 'sourceId', 'ruleId', 'ruleVersion', 'from', 'to'],
  additionalProperties: false,
} as const;
const viaRef = { type: 'object', properties: { form: form('via'), sourceId: text, intermediary: elementRef, firstLeg: storedRef, secondLeg: storedRef }, required: ['form', 'sourceId', 'intermediary', 'firstLeg', 'secondLeg'], additionalProperties: false } as const;

export const findCyclesDescriptor = {
  name: FIND_CYCLES_NAME,
  version: '1.0.0',
  kind: 'analysis',
  costClass: 'medium',
  inputSchema: {
    type: 'object',
    properties: { maxLength: { type: 'integer', minimum: 1, maximum: MAX_CYCLE_LENGTH }, increasingTime: { type: 'boolean' } },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      cycles: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            length: { type: 'integer', minimum: 1 },
            nodes: { type: 'array', minItems: 1, items: elementRef },
            edges: { type: 'array', minItems: 1, items: { anyOf: [storedRef, aggregateRef, derivedRef, viaRef] } },
          },
          required: ['length', 'nodes', 'edges'],
          additionalProperties: false,
        },
      },
      cycleCount: {
        type: 'object',
        properties: { quality: { type: 'string', enum: ['exact', 'lowerBound'] }, value: { type: 'integer', minimum: 0 }, scope: { type: 'string', enum: [COUNT_SCOPE] } },
        required: ['quality', 'value', 'scope'],
        additionalProperties: false,
      },
    },
    required: ['cycles', 'cycleCount'],
    additionalProperties: false,
  },
} as const;

const inputSchema = z.strictObject({ maxLength: z.number().int().min(1).max(MAX_CYCLE_LENGTH).optional(), increasingTime: z.boolean().optional() });

export interface FindCyclesToolOptions {
  readonly runner: AnalysisRunner;
  /** The subgraph to search: already retrieved by the host, bounded, of one source, through the host's own gate. The model never supplies it. */
  readonly projection: () => Projection | Promise<Projection>;
  readonly signal?: AbortSignal;
}

const FAILED = 'failed' as const;

/**
 * The `find_cycles` tool: cycles of the host's subgraph up to a length, optionally only those whose edge times increase. Its only inputs are those two
 * settings; the result cites each edge of each cycle and a coverage line, and its count is labelled `exact` when the run finished and `lowerBound` when a limit stopped it.
 */
export function createFindCyclesTool(options: FindCyclesToolOptions): ToolImplementation {
  return {
    descriptor: findCyclesDescriptor,
    description: 'Finds cycles among the retrieved elements: closed loops of relationships up to a length, each listed once with the relationships it uses. Optionally keeps only the cycles whose relationships follow one another in time.',
    schema: inputSchema,
    run: async (args): Promise<ToolResult> => {
      const settings = { ...(typeof args['maxLength'] === 'number' ? { maxLength: args['maxLength'] } : {}), ...(typeof args['increasingTime'] === 'boolean' ? { increasingTime: args['increasingTime'] } : {}) };
      const projection = await options.projection();
      let result;
      try {
        result = await options.runner.run({ algorithm: FIND_CYCLES_NAME, version: FIND_CYCLES_VERSION, settings, projection, ...(options.signal === undefined ? {} : { signal: options.signal }) });
      } catch (error) {
        if (error instanceof AnalysisRequestError) return { status: FAILED, code: error.code };
        throw error;
      }
      if (result.completion.status === 'refused') return { status: 'refused', code: result.completion.code };
      const cycles = result.findings.map((finding) => finding.payload);
      const cycleCount: CountLabel = { quality: result.completion.status === 'complete' ? 'exact' : 'lowerBound', value: cycles.length, scope: COUNT_SCOPE };
      const seen = new Set<string>();
      const citations: Citation[] = [];
      for (const finding of result.findings) {
        for (const ref of finding.evidence) {
          const key = canonicalJson(ref);
          if (seen.has(key)) continue;
          seen.add(key);
          citations.push({ kind: 'element', ref });
        }
      }
      citations.push({ kind: 'coverage', key: FIND_CYCLES_COVERAGE_KEY });
      const output = { cycles, cycleCount };
      if (result.completion.status === 'partial') return { status: 'partial', output, citations, coverage: result.input, omitted: result.completion.notDone };
      return { status: 'ok', output, citations, coverage: result.input };
    },
  };
}
