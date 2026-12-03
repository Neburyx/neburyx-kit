import type { ContractCases } from './contract-harness.ts';

const text = { type: 'string' };
const element = { type: 'object', properties: { sourceId: text, entityType: text, stableId: text }, required: ['sourceId', 'entityType', 'stableId'], additionalProperties: false };
const exactCount = {
  type: 'object',
  properties: { quality: { type: 'string', enum: ['exact'] }, value: { type: 'integer', minimum: 0 }, scope: { type: 'string', enum: ['input'] } },
  required: ['quality', 'value', 'scope'],
  additionalProperties: false,
};
const unknownCount = {
  type: 'object',
  properties: { quality: { type: 'string', enum: ['unknown'] }, scope: { type: 'string', enum: ['input'] } },
  required: ['quality', 'scope'],
  additionalProperties: false,
};
const partCount = { anyOf: [exactCount, unknownCount] };
const measures = ['degree', 'betweenness', 'pagerank'];

/** Version 1.0.0 of the tool's descriptor, written out here and not read from the tool, so a change to the tool's own descriptor shows as a failure. */
const descriptor = {
  name: 'rank_and_group',
  version: '1.0.0',
  kind: 'analysis',
  costClass: 'high',
  inputSchema: {
    type: 'object',
    properties: {
      measure: { type: 'string', enum: measures },
      top: { type: 'integer', minimum: 1, maximum: 100 },
      seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
      resolution: { type: 'number', minimum: 0.1, maximum: 10 },
    },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      measure: { type: 'string', enum: measures },
      ranking: {
        type: 'array',
        items: {
          type: 'object',
          properties: { node: element, rank: { type: 'integer', minimum: 1 }, score: { type: 'number' }, group: { anyOf: [text, { type: 'null' }] } },
          required: ['node', 'rank', 'score', 'group'],
          additionalProperties: false,
        },
      },
      groups: {
        type: 'array',
        items: { type: 'object', properties: { id: text, size: { type: 'integer', minimum: 2 }, members: { type: 'array', items: element } }, required: ['id', 'size', 'members'], additionalProperties: false },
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
};

/** The contract of `rank_and_group`: its descriptor, the arguments it accepts and the ones it must refuse (a projection, a query or a limit among them). */
export const rankAndGroupContractCases: ContractCases = {
  descriptor,
  valid: [{}, { measure: 'degree' }, { measure: 'betweenness', top: 5 }, { measure: 'pagerank', top: 100, seed: 4294967295, resolution: 0.1 }, { seed: 0, resolution: 10 }],
  invalid: [{ measure: 'closeness' }, { top: 0 }, { top: 101 }, { top: 1.5 }, { seed: -1 }, { seed: 4294967296 }, { seed: 1.5 }, { resolution: 0.09 }, { resolution: 10.1 }, { projection: {} }, { query: 'x' }, { maxSteps: 1 }],
};
