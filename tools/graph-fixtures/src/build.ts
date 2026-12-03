import { COUNT_SCOPES, type Coverage, type CountLabel, type ElementRef, type ProjectionEdge, type ProjectionNode, type PropertyValue, type StoredEvidenceRef } from '@neburyx-kit/contracts';
import type { Rng } from './rng.ts';
import { ROLES, SOURCE_ID } from './types.ts';

export const party = (id: string): ElementRef => ({ sourceId: SOURCE_ID, entityType: 'Party', stableId: id });
export const marker = (id: string): ElementRef => ({ sourceId: SOURCE_ID, entityType: 'Marker', stableId: id });
export const relay = (id: string): ElementRef => ({ sourceId: SOURCE_ID, entityType: 'Relay', stableId: id });

export const actorNode = (id: string, values: PropertyValue[] = []): ProjectionNode => ({ ref: party(id), role: ROLES.actor, values });
export const identifierNode = (id: string, values: PropertyValue[]): ProjectionNode => ({ ref: marker(id), role: ROLES.identifier, values });

export const presentText = (key: string, text: string): PropertyValue => ({ key, state: 'present', dataClass: 'text', text });

export const storedRef = (type: string, from: string, to: string, stableId: string): StoredEvidenceRef => ({ form: 'stored', sourceId: SOURCE_ID, type, from, to, stableId });

export function storedEdge(type: string, from: ElementRef, to: ElementRef, stableId: string, role: string = ROLES.valueLink): ProjectionEdge {
  return { ref: storedRef(type, from.entityType, to.entityType, stableId), from, to, direction: 'directed', role };
}

const two = (value: number): string => String(value).padStart(2, '0');

/** An instant in 2031, drawn from the sequence; every field is in range, so it names a day that exists. */
export function instantFrom(rng: Rng): string {
  return `2031-${two(rng.between(1, 12))}-${two(rng.between(1, 28))}T${two(rng.between(0, 23))}:${two(rng.between(0, 59))}:${two(rng.between(0, 59))}Z`;
}

export const amountFrom = (rng: Rng): { value: string; unit: string } => ({ value: String(rng.between(1, 9999)), unit: 'XU' });

export const exactCount = (value: number, scope: string): CountLabel => ({ quality: 'exact', value, scope });
export const lowerBoundCount = (value: number, scope: string): CountLabel => ({ quality: 'lowerBound', value, scope });

/**
 * The retrieved count a scenario's terms give. It is exact only when every term is exact, a lower bound when a term is a lower bound,
 * and unknown when a term is estimated or unknown, so no number is stronger than its weakest part.
 */
export function combineTerms(terms: readonly CountLabel[], scope: string): CountLabel {
  if (terms.some((term) => term.quality === 'estimated' || term.quality === 'unknown')) return { quality: 'unknown', scope };
  const value = terms.reduce((sum, term) => sum + (term.quality === 'exact' || term.quality === 'lowerBound' ? term.value : 0), 0);
  return terms.some((term) => term.quality === 'lowerBound') ? lowerBoundCount(value, scope) : exactCount(value, scope);
}

export interface CoverageScenario {
  readonly scope: 'input' | 'page';
  readonly terms: readonly CountLabel[];
  readonly notRetrieved: CountLabel;
  readonly uncounted: number;
}

export const coverageOf = (scenario: CoverageScenario): Coverage => ({
  scope: scenario.scope,
  retrieved: combineTerms(scenario.terms, scenario.scope),
  notRetrieved: scenario.notRetrieved,
  uncounted: scenario.uncounted,
});

export const nothingBeyond: CountLabel = exactCount(0, COUNT_SCOPES.notRetrieved);
