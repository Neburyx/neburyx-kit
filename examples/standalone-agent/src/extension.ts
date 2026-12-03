import { createSearchEntitiesSpec, searchEntitiesDescriptor, type ReadToolSpec } from '@neburyx-kit/agent-kit';
import type { ContractCases } from '@neburyx-kit/agent-kit/testing';
import type { Coverage } from '@neburyx-kit/contracts';
import { SEARCHABLE, refOf } from './fixture.ts';
import { MAX_PAGES, PAGE_SIZE } from './host.ts';
import { LIST_RELATIONSHIPS_DESCRIPTOR } from './operations.ts';

const idOf = (element: { readonly ref: object }): string => ('stableId' in element.ref && typeof element.ref.stableId === 'string' ? element.ref.stableId : '');

/** The version of the replacement: the starter's schemas are kept and the version goes up by a patch. */
export const ORDERED_SEARCH_VERSION = '1.0.1';

/**
 * A replacement of the starter `search_entities`: the same name, kind and schemas, so the model and the host's operation are unchanged, and a version that does not go down. It returns its nodes in a fixed
 * order (by stable ID, descending) instead of the order the reader gave.
 */
export function createOrderedSearchSpec(recordCoverage: (coverage: Coverage) => string): ReadToolSpec {
  const starter = createSearchEntitiesSpec({ searchable: SEARCHABLE, recordCoverage, pageSize: PAGE_SIZE, maxPages: MAX_PAGES });
  return {
    ...starter,
    descriptor: { ...searchEntitiesDescriptor(SEARCHABLE), version: ORDERED_SEARCH_VERSION },
    toResult: (read, args) => starter.toResult({ ...read, elements: [...read.elements].sort((left, right) => (idOf(left) < idOf(right) ? 1 : idOf(left) > idOf(right) ? -1 : 0)) }, args),
  };
}

/** The cases the host's own `list_relationships` tool must pass: arguments its schemas agree on, valid and invalid. */
export const LIST_RELATIONSHIPS_CASES: ContractCases = {
  descriptor: LIST_RELATIONSHIPS_DESCRIPTOR,
  valid: [{ entity: refOf('item-1') }, { entity: refOf('item-3') }],
  invalid: [{}, { entity: { sourceId: 'example-source', entityType: 'thing' } }, { entity: refOf('item-1'), query: 'free text' }, { entity: { ...refOf('item-1'), extra: 'x' } }, { entity: 'item-1' }],
};
