import type { Coverage, ElementRef, EvidenceRef, ProjectionEdge, ProjectionNode, ReadRecord } from '@neburyx-kit/contracts';
import { createMemoryReader, type MemoryOperation, type MemoryPage } from '../src/testing/index.ts';
import { GET_ELEMENTS } from '../src/index.ts';
import { exact } from './read-fixtures.ts';

export const entityRef = (stableId: string, entityType = 'thing'): ElementRef => ({ sourceId: 'fixture', entityType, stableId });
export const storedRef = (stableId: string, from = 'thing', to = 'thing'): Extract<EvidenceRef, { form: 'stored' }> => ({ form: 'stored', sourceId: 'fixture', type: 'link', from, to, stableId });
export const aggregateRef = (left = 'a', right = 'b'): Extract<EvidenceRef, { form: 'aggregate' }> => ({ form: 'aggregate', sourceId: 'fixture', type: 'link', from: entityRef(left), to: entityRef(right) });
export const derivedRef = (): Extract<EvidenceRef, { form: 'derived' }> => ({ form: 'derived', sourceId: 'fixture', ruleId: 'rule-1', ruleVersion: 1, from: entityRef('a'), to: entityRef('b') });
export const viaRef = (): Extract<EvidenceRef, { form: 'via' }> => ({ form: 'via', sourceId: 'fixture', intermediary: entityRef('m'), firstLeg: storedRef('leg-1'), secondLeg: storedRef('leg-2') });

export const nodeOf = (stableId: string, extra: Partial<ProjectionNode> = {}): ProjectionNode => ({ ref: entityRef(stableId), values: [], ...extra });
export const edgeOf = (ref: Exclude<EvidenceRef, { form: 'aggregate' }>): ProjectionEdge => ({ ref, from: entityRef('a'), to: entityRef('b'), direction: 'directed' });
export const aggregateEdge = (): ProjectionEdge => ({ ref: aggregateRef(), from: entityRef('a'), to: entityRef('b'), direction: 'directed', memberCount: exact(3, 'members'), memberData: 'none' });

export const coverageOf = (parts: Partial<Coverage> = {}): Coverage => ({ scope: 'page', retrieved: exact(1), notRetrieved: exact(0, 'not-retrieved'), uncounted: 0, ...parts });
export const pageOf = (elements: MemoryPage['elements'], coverage: Coverage = coverageOf()): MemoryPage => ({ elements, coverage });

/** A reader serving `get_elements` from the pages a function gives for the parameters it receives. */
export const readerFor = (serve: MemoryOperation) => createMemoryReader({ [GET_ELEMENTS]: serve });

/** The evidence set of a host: records stored by the recorder, keys of the form a checked answer reads, unique across every spec that shares the set. */
export function evidenceSet() {
  const records: ReadRecord[] = [];
  let count = 0;
  return {
    records,
    record: ({ listed, coverage }: { readonly listed: readonly (ElementRef | EvidenceRef)[]; readonly coverage: Coverage }) => {
      count += 1;
      const readKey = `s${count}`;
      const coverageKey = `c${count}`;
      records.push({ kind: 'read', key: readKey, listed: [...listed], coverage }, { kind: 'coverage', key: coverageKey, coverage });
      return { readKey, coverageKey };
    },
  };
}
