import type { ElementRef, EvidenceRef, Projection } from '@neburyx-kit/contracts';

type Listed = ElementRef | EvidenceRef | undefined;

/** The stable ID a reference ends in, or `?` for a form that has none. */
export const stableIdOf = (ref: unknown): string => (typeof ref === 'object' && ref !== null && 'stableId' in ref && typeof ref.stableId === 'string' ? ref.stableId : '?');

export const stableIds = (refs: readonly unknown[]): string[] => refs.map(stableIdOf);

export const sorted = (values: readonly string[]): string[] => [...values].sort();

/** The stable IDs of the edges of a projection that join one of the actors to one of the identifier nodes, in either direction. */
export function edgesBetween(projection: Projection, actors: readonly string[], identifiers: readonly string[]): string[] {
  const joins = (from: Listed, to: Listed): boolean => actors.includes(stableIdOf(from)) && identifiers.includes(stableIdOf(to));
  return sorted(projection.edges.filter((edge) => joins(edge.from, edge.to) || joins(edge.to, edge.from)).map((edge) => stableIdOf(edge.ref)));
}

/** A finding's payload field as a list. */
export function listOf(payload: Readonly<Record<string, unknown>>, key: string): unknown[] {
  const value = payload[key];
  return Array.isArray(value) ? value : [];
}
