import { sharedIdentifiersDescriptor } from '../shared-identifiers-tool.ts';
import type { ContractCases } from './contract-harness.ts';

/** The cases the tool's contract is checked with: the descriptor and the arguments to accept and refuse. */
export const sharedIdentifiersContractCases: ContractCases = {
  descriptor: sharedIdentifiersDescriptor,
  valid: [{}, { basis: 'node' }, { basis: 'value' }, { basis: 'both' }],
  invalid: [{ basis: 'other' }, { basis: 7 }, { roles: {} }, { limits: {} }, { query: 'x' }],
};
