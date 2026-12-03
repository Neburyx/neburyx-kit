import { SCREEN_LIST_DESCRIPTOR } from '../screen-list.ts';
import type { ContractCases } from './contract-harness.ts';

const names = (count: number): string[] => Array.from({ length: count }, (_, index) => `Name ${String(index)}`);

/** The contract of `screen_list`: the descriptor and the arguments it must accept and refuse. A replacement runs the same cases through `toolContractFailures`. */
export const SCREEN_LIST_CASES: ContractCases = {
  descriptor: SCREEN_LIST_DESCRIPTOR,
  valid: [
    { names: ['Marvelo Quentrix'] },
    { identifiers: [{ kind: 'serial', value: 'kz-000001-42' }] },
    { names: names(10), identifiers: [{ kind: 'serial', value: 'a' }], listIds: ['list-a'], threshold: 0.9, limit: 5 },
    { names: ['A'], threshold: 0, limit: 100 },
  ],
  invalid: [
    { names: 'Marvelo Quentrix' },
    { names: names(11) },
    { names: [''] },
    { names: ['x'.repeat(257)] },
    { identifiers: [{ kind: 'serial' }] },
    { identifiers: [{ kind: 'serial', value: 'a', extra: true }] },
    { threshold: 1.5 },
    { threshold: -0.1 },
    { limit: 0 },
    { limit: 101 },
    { limit: 2.5 },
    { listIds: names(21) },
    { query: 'MATCH (n) RETURN n' },
    { names: ['A'], unknown: 1 },
  ],
};
