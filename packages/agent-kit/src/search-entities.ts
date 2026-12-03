import type { Citation, Coverage, OperationDescriptor, ToolDescriptor, ToolResult } from '@neburyx-kit/contracts';
import { z } from 'zod';
import type { ReadToolSpec } from './read-dispatch.ts';

export const SEARCH_ENTITIES = 'search_entities';
/** The longest value one call may search for, counted in code points. A starting figure. */
export const MAX_VALUE_LENGTH = 256;
/** The most nodes one call may return. A starting figure; the host's page size and page limit must fit within it. */
export const MAX_NODES = 25;

const VERSION = '1.0.0';
const MORE_AVAILABLE_CODE = 'more-available';
const COVERAGE_KEY = /^c\d+$/u;
export const SEARCH_INVALID_COVERAGE_KEY_CODE = 'invalid-coverage-key';
export const SEARCH_UNEXPECTED_ELEMENT_CODE = 'unexpected-element';
export const SEARCH_OVER_CAP_CODE = 'over-cap';

/** A searchable list or a page setting that cannot build a search tool. */
export class SearchConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchConfigError';
  }
}

type Schema = Record<string, unknown>;

function checkSearchable(searchable: readonly string[]): void {
  if (searchable.length === 0) throw new SearchConfigError('no searchable property');
  if (searchable.some((name) => typeof name !== 'string' || name === '')) throw new SearchConfigError('an empty property name');
  if (new Set(searchable).size !== searchable.length) throw new SearchConfigError('a repeated property name');
}

const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1;

const text: Schema = { type: 'string', minLength: 1 };
const valueSchema: Schema = { type: 'string', minLength: 1, maxLength: MAX_VALUE_LENGTH };
const nodeSchema: Schema = { type: 'object', properties: { ref: { type: 'object' }, values: { type: 'array' } }, required: ['ref', 'values'] };

/** The descriptor of `search_entities` for a host's searchable properties: `property` is one of them, so the model sees the list. Throws `SearchConfigError` for an empty list, an empty name or a repeated one. */
export function searchEntitiesDescriptor(searchable: readonly string[]): ToolDescriptor {
  checkSearchable(searchable);
  return {
    name: SEARCH_ENTITIES,
    version: VERSION,
    kind: 'read',
    costClass: 'low',
    inputSchema: {
      type: 'object',
      properties: { property: { type: 'string', enum: [...searchable] }, value: valueSchema, continuation: text },
      required: ['property', 'value'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { nodes: { type: 'array', items: nodeSchema, maxItems: MAX_NODES }, continuation: text, coverageKey: { type: 'string', pattern: '^c\\d+$' } },
      required: ['nodes'],
      additionalProperties: false,
    },
  };
}

/** The operation a host registers for `search_entities`: the property and the value, closed, with no field for query text. The continuation travels as the request's continuation, not as a parameter. */
export const SEARCH_ENTITIES_OPERATION: OperationDescriptor = {
  name: SEARCH_ENTITIES,
  version: VERSION,
  parameters: { type: 'object', properties: { property: text, value: valueSchema }, required: ['property', 'value'], additionalProperties: false },
};

export interface SearchEntitiesOptions {
  /** The names of the properties the host marked searchable. */
  readonly searchable: readonly string[];
  /**
   * Records the coverage of a result that holds no node as a coverage record the host can cite, and returns its key (`c` and digits). Called once for each such result, so two empty results get two keys.
   */
  readonly recordCoverage: (coverage: Coverage) => string;
  /** The page size the host gave its dispatch. */
  readonly pageSize: number;
  /** The page limit the host gave its dispatch. */
  readonly maxPages: number;
}

/**
 * The spec of the `search_entities` read tool, for `dispatch.tool(spec)`. The host gives the dispatch the same `pageSize` and `maxPages`; their product may not exceed `MAX_NODES`, so one call cannot return
 * more nodes than the cap. A reader that returns more anyway makes the result fail with `over-cap`. Throws `SearchConfigError` for a bad list or a setting that does not fit.
 */
export function createSearchEntitiesSpec(options: SearchEntitiesOptions): ReadToolSpec {
  checkSearchable(options.searchable);
  if (!isWhole(options.pageSize) || !isWhole(options.maxPages)) throw new SearchConfigError('pageSize and maxPages must be whole numbers of at least 1');
  if (options.pageSize * options.maxPages > MAX_NODES) throw new SearchConfigError(`pageSize times maxPages exceeds ${MAX_NODES}`);
  const searchable = new Set(options.searchable);
  return {
    descriptor: searchEntitiesDescriptor(options.searchable),
    description: `Finds entities by the value of a searchable property (${options.searchable.join(', ')}). Give the property and the value; at most ${MAX_NODES} matches come back per call, and when the result has a continuation, give it back with the same property and value to read the next batch.`,
    schema: z.strictObject({
      property: z.string().refine((name) => searchable.has(name)),
      value: z.string().min(1).refine((value) => [...value].length <= MAX_VALUE_LENGTH),
      continuation: z.string().min(1).optional(),
    }),
    toParameters: (args) => ({ property: args['property'], value: args['value'] }),
    toContinuation: (args) => (typeof args['continuation'] === 'string' ? args['continuation'] : undefined),
    toResult: (read): ToolResult => {
      if (read.elements.some((element) => 'from' in element)) return { status: 'failed', code: SEARCH_UNEXPECTED_ELEMENT_CODE };
      if (read.elements.length > MAX_NODES) return { status: 'failed', code: SEARCH_OVER_CAP_CODE };
      const nodes = read.elements;
      const key = nodes.length === 0 ? options.recordCoverage(read.coverage) : undefined;
      if (key !== undefined && !COVERAGE_KEY.test(key)) return { status: 'failed', code: SEARCH_INVALID_COVERAGE_KEY_CODE };
      const output = { nodes, ...(read.continuation === undefined ? {} : { continuation: read.continuation }), ...(key === undefined ? {} : { coverageKey: key }) };
      const citations: Citation[] = key === undefined ? nodes.map((node): Citation => ({ kind: 'element', ref: node.ref })) : [{ kind: 'coverage', key }];
      if (read.status === 'partial') return { status: 'partial', output, citations, coverage: read.coverage, omitted: read.notRead };
      return read.continuation === undefined
        ? { status: 'ok', output, citations, coverage: read.coverage }
        : { status: 'partial', output, citations, coverage: read.coverage, omitted: [{ code: MORE_AVAILABLE_CODE }] };
    },
  };
}
