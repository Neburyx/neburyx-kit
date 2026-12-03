import {
  aggregateEvidenceRefSchema,
  derivedEvidenceRefSchema,
  elementRefSchema,
  storedEvidenceRefSchema,
  viaEvidenceRefSchema,
  type Coverage,
  type ElementRef,
  type EvidenceRef,
  type OperationDescriptor,
  type ToolDescriptor,
  type ToolResult,
} from '@neburyx-kit/contracts';
import { z } from 'zod';
import type { ReadToolSpec } from './read-dispatch.ts';

export const GET_ELEMENTS = 'get_elements';
/** The most references one call may name, entities and relationships together. A starting figure. */
export const MAX_REFERENCES = 25;

const MORE_AVAILABLE_CODE = 'more-available';
const VERSION = '1.0.0';

type Schema = Record<string, unknown>;

const text: Schema = { type: 'string', minLength: 1 };
const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
const closed = (properties: Schema): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const literal = (value: string): Schema => ({ type: 'string', const: value });

const definitions: Schema = {
  elementRef: closed({ sourceId: text, entityType: text, stableId: text }),
  stored: closed({ form: literal('stored'), sourceId: text, type: text, from: text, to: text, stableId: text }),
  aggregate: closed({ form: literal('aggregate'), sourceId: text, type: text, from: ref('elementRef'), to: ref('elementRef') }),
  derived: closed({ form: literal('derived'), sourceId: text, ruleId: text, ruleVersion: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, from: ref('elementRef'), to: ref('elementRef') }),
  via: closed({ form: literal('via'), sourceId: text, intermediary: ref('elementRef'), firstLeg: ref('stored'), secondLeg: ref('stored') }),
};

interface Bounds {
  readonly min?: number;
  readonly max?: number;
}

const list = (items: Schema, bounds: Bounds): Schema => ({
  type: 'array',
  items,
  ...(bounds.min === undefined ? {} : { minItems: bounds.min }),
  ...(bounds.max === undefined ? {} : { maxItems: bounds.max }),
});

const relationshipItem: Schema = { oneOf: [ref('stored'), ref('aggregate'), ref('derived'), ref('via')] };

/** An object holding both arrays, each within its bounds. `required` names the arrays that must be present. */
function shape(entities: Bounds, relationships: Bounds, required: readonly string[]): Schema {
  return {
    type: 'object',
    properties: { entities: list(ref('elementRef'), entities), relationships: list(relationshipItem, relationships) },
    ...(required.length === 0 ? {} : { required }),
    additionalProperties: false,
  };
}

/** The schema of the references of one call: at least one reference, and `MAX_REFERENCES` or fewer in all, stated as the sized cases that together cover every split between the two arrays. */
function referencesSchema(required: readonly string[]): Schema {
  const sized = Array.from({ length: MAX_REFERENCES + 1 }, (_unused, entities) => shape({ max: entities }, { max: MAX_REFERENCES - entities }, required));
  const some = [shape({ min: 1 }, {}, ['entities']), shape({}, { min: 1 }, ['relationships'])];
  return { ...shape({}, {}, required), $defs: definitions, allOf: [{ anyOf: some }, { anyOf: sized }] };
}

const nodeSchema: Schema = { type: 'object', properties: { ref: { type: 'object' }, values: { type: 'array' } }, required: ['ref', 'values'] };
const edgeSchema: Schema = { type: 'object', properties: { ref: { type: 'object' }, from: { type: 'object' }, to: { type: 'object' } }, required: ['ref', 'from', 'to'] };

export const GET_ELEMENTS_DESCRIPTOR: ToolDescriptor = {
  name: GET_ELEMENTS,
  version: VERSION,
  kind: 'read',
  costClass: 'low',
  inputSchema: referencesSchema([]),
  outputSchema: {
    type: 'object',
    properties: { nodes: { type: 'array', items: nodeSchema }, edges: { type: 'array', items: edgeSchema } },
    required: ['nodes', 'edges'],
    additionalProperties: false,
  },
};

/** The operation a host registers for `get_elements` and binds the tool to. Its parameters are the tool's references, both arrays given. */
export const GET_ELEMENTS_OPERATION: OperationDescriptor = { name: GET_ELEMENTS, version: VERSION, parameters: referencesSchema(['entities', 'relationships']) };

const relationshipRef = z.discriminatedUnion('form', [storedEvidenceRefSchema, aggregateEvidenceRefSchema, derivedEvidenceRefSchema.omit({ supporting: true }), viaEvidenceRefSchema]);

const argumentsSchema = z
  .strictObject({ entities: z.array(elementRefSchema).optional(), relationships: z.array(relationshipRef).optional() })
  .superRefine((value, context) => {
    const count = (value.entities?.length ?? 0) + (value.relationships?.length ?? 0);
    if (count === 0) context.addIssue({ code: 'custom', message: 'no reference' });
    if (count > MAX_REFERENCES) context.addIssue({ code: 'custom', message: 'too many references' });
  });

/** A host's store for the evidence a result cites: it keeps the records and returns the keys the result cites, unique within the host's evidence set. */
export type GetElementsRecorder = (input: { readonly listed: readonly (ElementRef | EvidenceRef)[]; readonly coverage: Coverage }) => { readonly readKey: string; readonly coverageKey: string };

export interface GetElementsOptions {
  readonly record: GetElementsRecorder;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function withoutRepeats<Item>(items: readonly Item[]): Item[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = canonical(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The spec of the `get_elements` tool for `createReadDispatch(...).tool(spec)`: entities and relationships by reference, each result cited through the host's recorder. */
export function createGetElementsSpec(options: GetElementsOptions): ReadToolSpec {
  return {
    descriptor: GET_ELEMENTS_DESCRIPTOR,
    description: `Fetches entities and relationships by reference. Give the references of the entities and of the relationships to read; what the source has for each comes back with its coverage. Name at least one and at most ${MAX_REFERENCES} references in all.`,
    schema: argumentsSchema,
    toParameters: (args) => {
      const parsed = argumentsSchema.parse(args);
      return { entities: withoutRepeats(parsed.entities ?? []), relationships: withoutRepeats(parsed.relationships ?? []) };
    },
    toResult: (read): ToolResult => {
      const nodes = read.elements.filter((element) => !('from' in element));
      const edges = read.elements.filter((element) => 'from' in element);
      const listed = read.elements.map((element) => element.ref);
      const { readKey, coverageKey } = options.record({ listed, coverage: read.coverage });
      const citations = [
        { kind: 'read', key: readKey },
        { kind: 'coverage', key: coverageKey },
        ...listed.map((reference) => ({ kind: 'element', ref: reference }) as const),
      ] as const;
      const base = { output: { nodes, edges }, citations: [...citations], coverage: read.coverage };
      if (read.status === 'partial') return { status: 'partial', ...base, omitted: read.notRead };
      return read.continuation === undefined ? { status: 'ok', ...base } : { status: 'partial', ...base, omitted: [{ code: MORE_AVAILABLE_CODE }] };
    },
  };
}
