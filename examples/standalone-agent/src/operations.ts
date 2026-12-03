import { elementRefSchema, type Citation, type Coverage, type OperationDescriptor, type ToolResult } from '@neburyx-kit/contracts';
import type { ReadToolSpec } from '@neburyx-kit/agent-kit';
import { z } from 'zod';

export const LIST_RELATIONSHIPS = 'list_relationships';

const text = { type: 'string', minLength: 1 } as const;
const entity = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false } as const;

/** The host's own operation: the relationships of one entity. Its parameters are closed, with no field for query text. */
export const LIST_RELATIONSHIPS_OPERATION: OperationDescriptor = { name: LIST_RELATIONSHIPS, version: '1.0.0', parameters: { type: 'object', properties: { entity }, required: ['entity'], additionalProperties: false } };

export const LIST_RELATIONSHIPS_DESCRIPTOR = {
  name: LIST_RELATIONSHIPS,
  version: '1.0.0',
  kind: 'read',
  costClass: 'low',
  inputSchema: { type: 'object', properties: { entity }, required: ['entity'], additionalProperties: false },
  outputSchema: {
    type: 'object',
    properties: { edges: { type: 'array', items: { type: 'object', properties: { ref: { type: 'object' }, from: { type: 'object' }, to: { type: 'object' } }, required: ['ref', 'from', 'to'] } }, coverageKey: { type: 'string', pattern: '^c\\d+$' } },
    required: ['edges'],
    additionalProperties: false,
  },
} as const;

export interface ListRelationshipsOptions {
  /** Keeps the coverage of an empty result and returns the key the result cites. */
  readonly recordCoverage: (coverage: Coverage) => string;
}

/** The spec of the host's own read tool: the relationships of an entity, each cited by its reference. */
export function createListRelationshipsSpec(options: ListRelationshipsOptions): ReadToolSpec {
  return {
    descriptor: LIST_RELATIONSHIPS_DESCRIPTOR,
    description: 'Lists the relationships of an entity. Give the reference of the entity.',
    schema: z.strictObject({ entity: elementRefSchema }),
    toParameters: (args) => ({ entity: args['entity'] }),
    toResult: (read): ToolResult => {
      const edges = read.elements.filter((element) => 'from' in element);
      const coverageKey = edges.length === 0 ? options.recordCoverage(read.coverage) : undefined;
      const citations: Citation[] = coverageKey === undefined ? edges.map((edge): Citation => ({ kind: 'element', ref: edge.ref })) : [{ kind: 'coverage', key: coverageKey }];
      const output = { edges, ...(coverageKey === undefined ? {} : { coverageKey }) };
      return read.status === 'partial' ? { status: 'partial', output, citations, coverage: read.coverage, omitted: read.notRead } : { status: 'ok', output, citations, coverage: read.coverage };
    },
  };
}
