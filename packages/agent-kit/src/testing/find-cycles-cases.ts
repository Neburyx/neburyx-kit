import type { ContractCases } from './contract-harness.ts';

const text = { type: 'string' };
const element = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false };
const form = (name: string) => ({ type: 'string', enum: [name] });
const stored = { type: 'object', properties: { form: form('stored'), sourceId: text, type: text, from: text, to: text, stableId: text }, required: ['form', 'sourceId', 'type', 'from', 'to', 'stableId'], additionalProperties: false };
const aggregate = { type: 'object', properties: { form: form('aggregate'), sourceId: text, type: text, from: element, to: element }, required: ['form', 'sourceId', 'type', 'from', 'to'], additionalProperties: false };
const derived = {
  type: 'object',
  properties: { form: form('derived'), sourceId: text, ruleId: text, ruleVersion: { type: 'integer', minimum: 0 }, from: element, to: element, supporting: { type: 'array', items: { anyOf: [stored, aggregate] } } },
  required: ['form', 'sourceId', 'ruleId', 'ruleVersion', 'from', 'to'],
  additionalProperties: false,
};
const via = { type: 'object', properties: { form: form('via'), sourceId: text, intermediary: element, firstLeg: stored, secondLeg: stored }, required: ['form', 'sourceId', 'intermediary', 'firstLeg', 'secondLeg'], additionalProperties: false };

/** Version 1.0.0 of the tool's descriptor, written out here and not read from the tool, so a change to the tool's own descriptor shows as a failure. */
const descriptor = {
  name: 'find_cycles',
  version: '1.0.0',
  kind: 'analysis',
  costClass: 'medium',
  inputSchema: { type: 'object', properties: { maxLength: { type: 'integer', minimum: 1, maximum: 8 }, increasingTime: { type: 'boolean' } }, additionalProperties: false },
  outputSchema: {
    type: 'object',
    properties: {
      cycles: {
        type: 'array',
        items: {
          type: 'object',
          properties: { length: { type: 'integer', minimum: 1 }, nodes: { type: 'array', minItems: 1, items: element }, edges: { type: 'array', minItems: 1, items: { anyOf: [stored, aggregate, derived, via] } } },
          required: ['length', 'nodes', 'edges'],
          additionalProperties: false,
        },
      },
      cycleCount: {
        type: 'object',
        properties: { quality: { type: 'string', enum: ['exact', 'lowerBound'] }, value: { type: 'integer', minimum: 0 }, scope: { type: 'string', enum: ['input'] } },
        required: ['quality', 'value', 'scope'],
        additionalProperties: false,
      },
    },
    required: ['cycles', 'cycleCount'],
    additionalProperties: false,
  },
};

/** The contract of `find_cycles`: its descriptor, the arguments it accepts and the ones it must refuse (a projection, a query or a limit among them). */
export const findCyclesContractCases: ContractCases = {
  descriptor,
  valid: [{}, { maxLength: 3 }, { increasingTime: true }, { maxLength: 8, increasingTime: false }],
  invalid: [{ maxLength: 0 }, { maxLength: 9 }, { maxLength: 1.5 }, { maxLength: '3' }, { increasingTime: 'yes' }, { projection: {} }, { query: 'x' }, { maxSteps: 1 }],
};
