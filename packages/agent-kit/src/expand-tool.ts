import { INSTANT_PATTERN, compareDateTimes, isValidInstant, parseCountLabel, type Citation, type CountLabel, type Coverage, type OperationDescriptor, type ReadResult, type ToolResult } from '@neburyx-kit/contracts';
import { z } from 'zod';
import type { ReadToolSpec } from './read-dispatch.ts';

export const EXPAND_TOOL_NAME = 'expand';
export const EXPAND_OPERATION_NAME = 'expand_neighbours';
export const EXPAND_COVERAGE_KEY = /^c\d+$/u;
export const INVALID_COVERAGE_KEY_CODE = 'invalid-coverage-key';
export const FACET_KINDS = ['entityType', 'relationshipType'] as const;

export const text = { type: 'string', minLength: 1 } as const;
export const instant = { type: 'string', pattern: INSTANT_PATTERN } as const;
const typeList = { type: 'array', items: text } as const;
export const entity = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false } as const;

/**
 * The operation a host registers for `expand`: the entity to expand and optional filters, closed at every depth, with no field for query text. Direction is read by the host's operation as `any` when absent;
 * the host's operation applies the filters and its own page bound, and the reader owns the source, one-hop expansion and authorization.
 */
export const EXPAND_OPERATION: OperationDescriptor = {
  name: EXPAND_OPERATION_NAME,
  version: '1.0.0',
  parameters: {
    type: 'object',
    properties: { entity, neighbourTypes: typeList, relationshipTypes: typeList, direction: { type: 'string', enum: ['out', 'in', 'any'] }, from: instant, to: instant },
    required: ['entity'],
    additionalProperties: false,
  },
};

export const elementRef = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false } as const;
const storedRef = { type: 'object', properties: { form: { const: 'stored' }, sourceId: text, type: text, from: text, to: text, stableId: text }, required: ['form', 'sourceId', 'type', 'from', 'to', 'stableId'], additionalProperties: false } as const;
const aggregateRef = { type: 'object', properties: { form: { const: 'aggregate' }, sourceId: text, type: text, from: elementRef, to: elementRef }, required: ['form', 'sourceId', 'type', 'from', 'to'], additionalProperties: false } as const;
const derivedRef = {
  type: 'object',
  properties: { form: { const: 'derived' }, sourceId: text, ruleId: text, ruleVersion: { type: 'integer', minimum: 0 }, from: elementRef, to: elementRef, supporting: { type: 'array', items: { oneOf: [storedRef, aggregateRef] } } },
  required: ['form', 'sourceId', 'ruleId', 'ruleVersion', 'from', 'to'],
  additionalProperties: false,
} as const;
const viaRef = { type: 'object', properties: { form: { const: 'via' }, sourceId: text, intermediary: elementRef, firstLeg: storedRef, secondLeg: storedRef }, required: ['form', 'sourceId', 'intermediary', 'firstLeg', 'secondLeg'], additionalProperties: false } as const;
export const edgeRef = { oneOf: [storedRef, aggregateRef, derivedRef, viaRef] } as const;
const count = { type: 'integer', minimum: 0 } as const;
const label = {
  oneOf: [
    { type: 'object', properties: { quality: { const: 'unknown' }, scope: text }, required: ['quality', 'scope'], additionalProperties: false },
    { type: 'object', properties: { quality: { enum: ['exact', 'lowerBound'] }, value: count, scope: text }, required: ['quality', 'value', 'scope'], additionalProperties: false },
    { type: 'object', properties: { quality: { const: 'estimated' }, value: count, scope: text, observedAt: instant }, required: ['quality', 'value', 'scope'], additionalProperties: false },
  ],
} as const;

const inputSchema = {
  type: 'object',
  properties: { entity, neighbourTypes: typeList, relationshipTypes: typeList, direction: { type: 'string', enum: ['out', 'in', 'any'] }, from: instant, to: instant, continuation: text },
  required: ['entity'],
  additionalProperties: false,
} as const;

const outputSchema = {
  type: 'object',
  properties: {
    neighbours: { type: 'array', items: { type: 'object', properties: { ref: elementRef, role: text }, required: ['ref'], additionalProperties: false } },
    edges: {
      type: 'array',
      items: {
        type: 'object',
        properties: { ref: edgeRef, from: elementRef, to: elementRef, direction: { type: 'string', enum: ['directed', 'undirected'] }, role: text, observedAt: instant, validFrom: instant, validTo: instant },
        required: ['ref', 'from', 'to', 'direction'],
        additionalProperties: false,
      },
    },
    continuation: text,
    coverageKey: { type: 'string', pattern: '^c\\d+$' },
    facets: { type: 'array', items: { type: 'object', properties: { by: { type: 'string', enum: [...FACET_KINDS] }, value: text, count: label }, required: ['by', 'value', 'count'], additionalProperties: false } },
  },
  required: ['neighbours', 'edges'],
  additionalProperties: false,
} as const;

export const EXPAND_TOOL_DESCRIPTOR = { name: EXPAND_TOOL_NAME, version: '1.0.0', kind: 'read', costClass: 'low', inputSchema, outputSchema } as const;

const names = z.array(z.string().min(1));
const instantText = z.string().regex(new RegExp(INSTANT_PATTERN)).refine(isValidInstant);
const hasDuplicate = (list: readonly string[] | undefined): boolean => list !== undefined && new Set(list).size !== list.length;

/** The arguments the model may give; closed at the root and in `entity`. A duplicate type, an impossible date and a window that ends before it starts are refused here, since a schema cannot say them. */
export const expandArgumentsSchema = z
  .strictObject({
    entity: z.strictObject({ sourceId: z.string().min(1), entityType: z.string().min(1), stableId: z.string().min(1) }),
    neighbourTypes: names.optional(),
    relationshipTypes: names.optional(),
    direction: z.enum(['out', 'in', 'any']).optional(),
    from: instantText.optional(),
    to: instantText.optional(),
    continuation: z.string().min(1).optional(),
  })
  .refine((args) => !hasDuplicate(args.neighbourTypes) && !hasDuplicate(args.relationshipTypes))
  .refine((args) => args.from === undefined || args.to === undefined || compareDateTimes(args.from, args.to) <= 0);

type Page = Extract<ReadResult, { status: 'ok' | 'partial' }>;
type Element = Page['elements'][number];
export const isEdge = (element: Element): element is Extract<Element, { direction: unknown }> => 'direction' in element;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isFacetKind = (value: unknown): value is (typeof FACET_KINDS)[number] => FACET_KINDS.some((kind) => kind === value);

interface Facet {
  readonly by: (typeof FACET_KINDS)[number];
  readonly value: string;
  readonly count: CountLabel;
}

/** The facets the reader gave that are well formed, in order; none are made up. */
function facetsOf(data: unknown): Facet[] {
  if (!isRecord(data) || !Array.isArray(data['facets'])) return [];
  const facets: Facet[] = [];
  for (const entry of data['facets']) {
    if (!isRecord(entry) || !isFacetKind(entry['by']) || typeof entry['value'] !== 'string' || entry['value'] === '') continue;
    const count = parseCountLabel(entry['count']);
    if (count.ok) facets.push({ by: entry['by'], value: entry['value'], count: count.value });
  }
  return facets;
}

export function edgeOutput(edge: Extract<Element, { direction: unknown }>) {
  return {
    ref: edge.ref,
    from: edge.from,
    to: edge.to,
    direction: edge.direction,
    ...(edge.role === undefined ? {} : { role: edge.role }),
    ...(edge.observedAt === undefined ? {} : { observedAt: edge.observedAt }),
    ...(edge.validFrom === undefined ? {} : { validFrom: edge.validFrom }),
    ...(edge.validTo === undefined ? {} : { validTo: edge.validTo }),
  };
}

export interface ExpandToolOptions {
  /**
   * Records the coverage of a result that holds no neighbour and no edge as a coverage record the host can cite, and returns its key (`c` and digits). The tool calls it once for each such result,
   * so two empty results get two keys; the host keeps the record for the evidence set of the answer.
   */
  readonly recordCoverage: (coverage: Coverage) => string;
}

/**
 * The spec of the `expand` read tool, for `dispatch.tool(spec)`. A host registers `EXPAND_OPERATION`, binds `expand` to its operation and adds the tool as a starter. The result lists neighbours and edges as the reader
 * returned them, with the dispatch's coverage as the result's coverage, the continuation when more can be read, and the reader's facets when exactly one page was retained.
 */
export function createExpandToolSpec(options: ExpandToolOptions): ReadToolSpec {
  return {
    descriptor: EXPAND_TOOL_DESCRIPTOR,
    description: 'Lists the entities one step from an entity and the relationships to them, in a bounded batch of pages of a size the host fixes. Narrow with neighbour types, relationship types, direction and a time window; when the result has a continuation, give it back to read the next batch.',
    schema: expandArgumentsSchema,
    toParameters: (args) => Object.fromEntries(Object.entries(args).filter(([name, value]) => name !== 'continuation' && value !== undefined)),
    toContinuation: (args) => (typeof args['continuation'] === 'string' ? args['continuation'] : undefined),
    toResult: (read): ToolResult => {
      const neighbours = read.elements.flatMap((element) => (isEdge(element) ? [] : [{ ref: element.ref, ...(element.role === undefined ? {} : { role: element.role }) }]));
      const edges = read.elements.filter(isEdge).map(edgeOutput);
      const cited: Citation[] = [...neighbours.map((neighbour): Citation => ({ kind: 'element', ref: neighbour.ref })), ...edges.map((edge): Citation => ({ kind: 'element', ref: edge.ref }))];
      const empty = cited.length === 0;
      const key = empty ? options.recordCoverage(read.coverage) : undefined;
      if (key !== undefined && !EXPAND_COVERAGE_KEY.test(key)) return { status: 'failed', code: INVALID_COVERAGE_KEY_CODE };
      const facets = facetsOf(read.data);
      const output = { neighbours, edges, ...(read.continuation === undefined ? {} : { continuation: read.continuation }), ...(key === undefined ? {} : { coverageKey: key }), ...(facets.length === 0 ? {} : { facets }) };
      const citations: Citation[] = key === undefined ? cited : [{ kind: 'coverage', key }];
      return read.status === 'partial' ? { status: 'partial', output, citations, coverage: read.coverage, omitted: read.notRead } : { status: 'ok', output, citations, coverage: read.coverage };
    },
  };
}

/** The cases a replacement of `expand` must pass with `toolContractFailures`: arguments the schemas agree on, valid and invalid. The rules a schema cannot state are in `expandBehaviourFailures`. */
export const EXPAND_CONTRACT_CASES = {
  descriptor: EXPAND_TOOL_DESCRIPTOR,
  valid: [
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' } },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' }, neighbourTypes: ['alpha'], relationshipTypes: ['rel-a'], direction: 'out', from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' },
  ],
  invalid: [
    {},
    { entity: { sourceId: 'fixture', entityType: 'thing' } },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub', extra: 'x' } },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' }, query: 'free text' },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' }, direction: 'sideways' },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' }, from: 'yesterday' },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' }, neighbourTypes: 'alpha' },
    { entity: { sourceId: 'fixture', entityType: 'thing', stableId: 'hub' }, continuation: '' },
  ],
} as const;
