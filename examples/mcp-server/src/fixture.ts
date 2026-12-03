import type { Coverage, ElementRef, Projection, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';

export const SOURCE_ID = 'example-source';
export const SEARCHABLE = ['alpha', 'beta'] as const;

const ENTITY_TYPE = 'thing';
const LINK_TYPE = 'link-kind';

interface Thing {
  readonly id: string;
  readonly alpha: string;
  readonly beta: string;
}

/** The synthetic source the registered read tool searches: enough items that one value matches more than one page. */
export const THINGS: readonly Thing[] = Array.from({ length: 12 }, (_unused, index) => ({ id: `item-${index + 1}`, alpha: index < 8 ? 'red' : 'blue', beta: index % 2 === 0 ? 'north' : 'south' }));

export const thingRef = (id: string): ElementRef => ({ sourceId: SOURCE_ID, entityType: ENTITY_TYPE, stableId: id });

const nodeOfThing = (thing: Thing): ProjectionNode => ({
  ref: thingRef(thing.id),
  values: [
    { key: 'alpha', state: 'present', dataClass: 'text', text: thing.alpha },
    { key: 'beta', state: 'present', dataClass: 'text', text: thing.beta },
  ],
});

/** The coverage of a page of entities: no relationship was loaded, so none is counted. */
export const pageCoverage = (): Coverage => ({ scope: 'page', retrieved: { quality: 'exact', value: 0, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 });

/** The things whose property holds the value exactly. */
export function findThings(property: string, value: string): ProjectionNode[] {
  if (property !== 'alpha' && property !== 'beta') return [];
  return THINGS.filter((thing) => thing[property] === value).map(nodeOfThing);
}

const nodeRef = (id: string): ElementRef => ({ sourceId: SOURCE_ID, entityType: 'node-kind', stableId: id });

const nodeOf = (id: string, role: string, value?: string): ProjectionNode => ({
  ref: nodeRef(id),
  role,
  values: value === undefined ? [] : [{ key: 'value', state: 'present', dataClass: 'text', text: value }],
});

interface EdgeExtras {
  readonly role: string;
  readonly observedAt?: string;
  readonly amount?: { readonly value: string; readonly unit: string };
}

const edgeOf = (id: string, from: string, to: string, extras: EdgeExtras): ProjectionEdge => ({
  ref: { form: 'stored', sourceId: SOURCE_ID, type: LINK_TYPE, from: 'node-kind', to: 'node-kind', stableId: id },
  from: nodeRef(from),
  to: nodeRef(to),
  direction: 'directed',
  ...extras,
});

const transfer = (id: string, from: string, to: string, observedAt: string, value: string): ProjectionEdge => edgeOf(id, from, to, { role: 'transfer', observedAt, amount: { value, unit: 'XU' } });
const holds = (id: string, actor: string, identifier: string): ProjectionEdge => edgeOf(id, actor, identifier, { role: 'holds' });

/**
 * The synthetic projection the analysis tools read, with the answers each is known to give:
 * - `a1` and `a2` both hold the identifier node `i1` (a node group), and `a3` and `a4` hold the identifier nodes `i2` and `i3`, which carry the same value (a value group);
 * - `a1`, `a2` and `a3` move 100 units of `XU` round a ring, `a1` to `a2` to `a3` and back, one minute apart (one cycle of length 3; `a2` and `a3` pass value on within 120 seconds);
 * - `a4`, `a5` and `a6` each send 10 units to `h1` (a fan-in of 3 at `h1`).
 * With `secondRing`, `b1`, `b2` and `b3` move value round a second ring.
 */
export function buildProjection(options: { readonly secondRing?: boolean } = {}): Projection {
  const ring = ['b1', 'b2', 'b3'];
  const nodes = [
    ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'h1'].map((id) => nodeOf(id, 'actor')),
    nodeOf('i1', 'identifier', 'v-one'),
    nodeOf('i2', 'identifier', 'v-shared'),
    nodeOf('i3', 'identifier', 'v-shared'),
    ...(options.secondRing === true ? ring.map((id) => nodeOf(id, 'actor')) : []),
  ];
  const edges = [
    holds('h-1', 'a1', 'i1'),
    holds('h-2', 'a2', 'i1'),
    holds('h-3', 'a3', 'i2'),
    holds('h-4', 'a4', 'i3'),
    transfer('t-1', 'a1', 'a2', '2031-05-01T10:00:00Z', '100'),
    transfer('t-2', 'a2', 'a3', '2031-05-01T10:01:00Z', '100'),
    transfer('t-3', 'a3', 'a1', '2031-05-01T10:02:00Z', '100'),
    transfer('t-4', 'a4', 'h1', '2031-05-01T10:03:00Z', '10'),
    transfer('t-5', 'a5', 'h1', '2031-05-01T10:03:10Z', '10'),
    transfer('t-6', 'a6', 'h1', '2031-05-01T10:03:20Z', '10'),
    ...(options.secondRing === true ? [transfer('t-7', 'b1', 'b2', '2031-05-01T10:04:00Z', '5'), transfer('t-8', 'b2', 'b3', '2031-05-01T10:04:10Z', '5'), transfer('t-9', 'b3', 'b1', '2031-05-01T10:04:20Z', '5')] : []),
  ];
  return {
    coverage: { scope: 'input', retrieved: { quality: 'exact', value: edges.length, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 },
    nodes,
    edges,
    incompleteLinks: [],
  };
}
