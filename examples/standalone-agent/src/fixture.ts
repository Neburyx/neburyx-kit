import type { Coverage, ElementRef, EvidenceRef, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';

export const SOURCE_ID = 'example-source';
export const ENTITY_TYPE = 'thing';
export const SEARCHABLE = ['alpha', 'beta'] as const;

interface Thing {
  readonly id: string;
  readonly alpha: string;
  readonly beta: string;
}

/** The synthetic source: three entities of one type with two searchable properties. */
export const THINGS: readonly Thing[] = [
  { id: 'item-1', alpha: 'red', beta: 'north' },
  { id: 'item-2', alpha: 'red', beta: 'south' },
  { id: 'item-3', alpha: 'blue', beta: 'north' },
];

export const refOf = (id: string): ElementRef => ({ sourceId: SOURCE_ID, entityType: ENTITY_TYPE, stableId: id });

export const nodeOfThing = (thing: Thing): ProjectionNode => ({
  ref: refOf(thing.id),
  values: [
    { key: 'alpha', state: 'present', dataClass: 'text', text: thing.alpha },
    { key: 'beta', state: 'present', dataClass: 'text', text: thing.beta },
  ],
});

/** The coverage of a page of entities: no relationship was loaded, so none is counted. */
export const pageCoverage = (): Coverage => ({ scope: 'page', retrieved: { quality: 'exact', value: 0, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 });

/** What a search over the source finds: the things whose property holds the value exactly. */
export function findThings(property: string, value: string): ProjectionNode[] {
  if (property !== 'alpha' && property !== 'beta') return [];
  return THINGS.filter((thing) => thing[property] === value).map(nodeOfThing);
}

/** The one relationship of the source, from `item-1` to `item-2`. */
export const RELATIONSHIP_TYPE = 'relates';
export const relationshipRef = (): Extract<EvidenceRef, { form: 'stored' }> => ({ form: 'stored', sourceId: SOURCE_ID, type: RELATIONSHIP_TYPE, from: ENTITY_TYPE, to: ENTITY_TYPE, stableId: 'rel-1' });
export const RELATIONSHIPS: readonly ProjectionEdge[] = [{ ref: relationshipRef(), from: refOf('item-1'), to: refOf('item-2'), direction: 'directed' }];

/** The entities the source holds for the references given; a reference with no entity is simply absent. */
export const thingsByRef = (refs: readonly { readonly stableId: string }[]): ProjectionNode[] => THINGS.filter((thing) => refs.some((ref) => ref.stableId === thing.id)).map(nodeOfThing);

/** The relationships that start or end at an entity. */
export const relationshipsOf = (stableId: string): ProjectionEdge[] => RELATIONSHIPS.filter((edge) => edge.from.stableId === stableId || edge.to.stableId === stableId);

/** The coverage of a page of relationships: every one the source holds for the entity was loaded. */
export const edgeCoverage = (count: number): Coverage => ({ scope: 'page', retrieved: { quality: 'exact', value: count, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 });
