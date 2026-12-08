import { AMOUNT_PATTERN, INSTANT_PATTERN, MAX_COUNT_VALUE, UNIT_PATTERN } from '@neburyx-kit/contracts';
import type { ContractCases } from './contract-harness.ts';

const text = { type: 'string' };
const element = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false };
const amount = {
  type: 'object',
  properties: { value: { type: 'string', pattern: AMOUNT_PATTERN }, unit: { type: 'string', pattern: UNIT_PATTERN } },
  required: ['value', 'unit'],
  additionalProperties: false,
};
const countLabel = {
  type: 'object',
  properties: { quality: { type: 'string', enum: ['exact', 'estimated', 'lowerBound', 'unknown'] }, value: { type: 'integer', minimum: 0 }, scope: text },
  required: ['quality', 'scope'],
  additionalProperties: false,
};
const counts = { type: 'array', items: { type: 'object', properties: { name: text, count: countLabel }, required: ['name', 'count'], additionalProperties: false } };
const fan = (direction: string) => ({
  type: 'object',
  properties: { node: element, direction: { type: 'string', enum: [direction] }, status: { type: 'string', enum: ['fan', 'undetermined'] }, counterparts: { type: 'array', items: element }, counts },
  required: ['node', 'direction', 'status', 'counterparts', 'counts'],
  additionalProperties: false,
});
const skipped = { type: 'array', items: { type: 'object', properties: { code: text, count: countLabel }, required: ['code', 'count'], additionalProperties: false } };

/** Version 1.1.0 of the tool's descriptor, written out here and not read from the tool, so a change to the tool's own descriptor shows as a failure. */
const descriptor = {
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
      maxDelaySeconds: { type: 'integer', minimum: 0, maximum: 31_536_000 },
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
      rapidMovement: {
        type: 'array',
        items: { type: 'object', properties: { node: element, unit: text, moved: amount, counts }, required: ['node', 'unit', 'moved', 'counts'], additionalProperties: false },
      },
      skipped: { type: 'object', properties: { fan: skipped, rapidMovement: skipped }, required: ['fan'], additionalProperties: false },
    },
    required: ['fanIn', 'fanOut', 'rapidMovement', 'skipped'],
    additionalProperties: false,
  },
};

const window = { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-02T00:00:00Z' };
const required = { ...window, minLinks: 3, maxDelaySeconds: 60 };

/** The contract of `flow_summary`: its descriptor, the arguments it accepts and the ones it must refuse (a projection, a query or a limit among them). */
export const flowSummaryContractCases: ContractCases = {
  descriptor,
  valid: [required, { windowEnd: window.windowEnd, minLinks: 3, maxDelaySeconds: 60 }, { windowStart: window.windowStart, minLinks: 3, maxDelaySeconds: 60 }, { ...required, linkRole: 'pays' }, { ...required, minAmount: { value: '10.5', unit: 'xu' } }, { ...required, minLinks: MAX_COUNT_VALUE, maxDelaySeconds: 0 }, { ...required, maxDelaySeconds: 31_536_000 }],
  invalid: [
    {},
    window,
    { minLinks: 3, maxDelaySeconds: 60 },
    { ...required, windowEnd: 'tomorrow' },
    { ...required, windowStart: '2026-01-01' },
    { ...required, minLinks: 0 },
    { ...required, minLinks: MAX_COUNT_VALUE + 1 },
    { ...required, minLinks: '3' },
    { ...required, maxDelaySeconds: -1 },
    { ...required, maxDelaySeconds: 31_536_001 },
    { ...required, maxDelaySeconds: 1.5 },
    { ...required, minAmount: { value: '1.50', unit: 'xu' } },
    { ...required, minAmount: { value: '1' } },
    { ...required, linkRole: '' },
    { ...required, projection: {} },
    { ...required, query: 'x' },
    { ...required, maxSteps: 1 },
  ],
};
