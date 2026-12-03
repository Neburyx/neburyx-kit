import { MAX_VALUE_LENGTH, searchEntitiesDescriptor } from '../search-entities.ts';
import type { ContractCases } from './contract-harness.ts';

/** The contract of `search_entities` for a host's searchable list: the descriptor, the arguments a tool must accept and the ones it must refuse. A replacement is run through the cases built from the same list. */
export function searchEntitiesContractCases(searchable: readonly string[]): ContractCases {
  const descriptor = searchEntitiesDescriptor(searchable);
  const [first = 'alpha'] = searchable;
  return {
    descriptor,
    valid: [
      { property: first, value: 'a' },
      { property: first, value: 'x'.repeat(MAX_VALUE_LENGTH) },
      { property: first, value: '\u{1F600}'.repeat(MAX_VALUE_LENGTH) },
      { property: first, value: 'a', continuation: 'next' },
      { property: first, value: "x' OR 1=1" },
    ],
    invalid: [
      {},
      { value: 'a' },
      { property: first },
      { property: `${first}-unlisted`, value: 'a' },
      { property: first, value: '' },
      { property: first, value: 'x'.repeat(MAX_VALUE_LENGTH + 1) },
      { property: first, value: '\u{1F600}'.repeat(MAX_VALUE_LENGTH + 1) },
      { property: first, value: 'a', continuation: '' },
      { property: first, value: 'a', query: 'free text' },
      { property: first, value: 'a', operation: 'other' },
      { property: 1, value: 'a' },
    ],
  };
}
