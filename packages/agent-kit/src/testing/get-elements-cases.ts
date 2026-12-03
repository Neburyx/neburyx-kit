import { GET_ELEMENTS_DESCRIPTOR, MAX_REFERENCES } from '../get-elements.ts';
import type { ContractCases } from './contract-harness.ts';

const entity = (stableId: string) => ({ sourceId: 'cases', entityType: 'thing', stableId });
const stored = (stableId: string) => ({ form: 'stored', sourceId: 'cases', type: 'link', from: 'thing', to: 'thing', stableId });
const derived = { form: 'derived', sourceId: 'cases', ruleId: 'rule-1', ruleVersion: 1, from: entity('a'), to: entity('b') };
const aggregate = { form: 'aggregate', sourceId: 'cases', type: 'link', from: entity('a'), to: entity('b') };
const via = { form: 'via', sourceId: 'cases', intermediary: entity('m'), firstLeg: stored('leg-1'), secondLeg: stored('leg-2') };
const half = Math.ceil((MAX_REFERENCES + 1) / 2);
const many = (count: number, make: (stableId: string) => unknown) => Array.from({ length: count }, (_unused, index) => make(`item-${index}`));

/** The contract of `get_elements` as its owner fixed it: the descriptor, the arguments a tool must accept and the arguments it must refuse. A replacement is run through the cases of the tool it replaces. */
export const getElementsContractCases: ContractCases = {
  descriptor: GET_ELEMENTS_DESCRIPTOR,
  valid: [
    { entities: [entity('a')] },
    { relationships: [stored('r')] },
    { entities: [entity('a')], relationships: [stored('r'), derived] },
    { entities: many(MAX_REFERENCES, entity) },
    { relationships: [aggregate, via] },
    { entities: many(10, entity), relationships: many(MAX_REFERENCES - 10, stored) },
  ],
  invalid: [
    {},
    { entities: [], relationships: [] },
    { entities: many(MAX_REFERENCES + 1, entity) },
    { entities: many(half, entity), relationships: many(MAX_REFERENCES + 1 - half, stored) },
    { entities: [{ sourceId: 'cases', entityType: 'thing' }] },
    { entities: [entity('a')], operation: 'other' },
    { entities: [entity('a')], query: 'free text' },
    { relationships: [{ ...derived, supporting: [stored('r')] }] },
    { entities: ['a'] },
  ],
};
