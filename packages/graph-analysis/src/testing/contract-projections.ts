import type { CountLabel, Coverage, IncompleteLink, Projection, ProjectionEdge, ProjectionNode, PropertyValue } from '@neburyx-kit/contracts';
import { TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE, buildProjection, elementRef, exactCoverage, node, storedEdge } from './projections.ts';

const AT = '2026-03-01T10:00:00Z';
const stored = (stableId: string, type = TEST_EDGE_TYPE) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });
const exactMembers = (value: number): CountLabel => ({ quality: 'exact', value, scope: 'members' });

function aggregate(stableFrom: string, stableTo: string, memberData: 'none' | 'partial' | 'complete', memberCount: CountLabel, members: readonly string[], withTimes = true): ProjectionEdge {
  return {
    ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: elementRef(stableFrom), to: elementRef(stableTo) },
    from: elementRef(stableFrom),
    to: elementRef(stableTo),
    direction: 'directed',
    ...(withTimes ? { observedFirst: AT, observedLast: AT } : {}),
    memberCount,
    memberData,
    ...(members.length === 0 ? {} : { members: members.map((id) => ({ ref: stored(id), observedAt: AT })) }),
  };
}

const ids = (count: number): string[] => Array.from({ length: count }, (_, index) => `n${index + 1}`);
const timed = (stableId: string, from: string, to: string): ProjectionEdge => storedEdge(stableId, from, to, { observedAt: AT });

/** A ring of `size` nodes, every edge timed, with a chord edge for each node so that the ring is not the only way round. */
export function ringProjection(size: number): Projection {
  const names = ids(size);
  const ring = names.map((name, index) => timed(`r${index + 1}`, name, names[(index + 1) % size] ?? name));
  const chords = names.map((name, index) => timed(`c${index + 1}`, name, names[(index + 2) % size] ?? name));
  return buildProjection({ nodes: names.map((name) => node(name)), edges: [...ring, ...chords] });
}

/** A chain of `size` nodes in one direction, for paths and for runs long enough to be stopped part way. */
export function chainProjection(size: number): Projection {
  const names = ids(size);
  return buildProjection({ nodes: names.map((name) => node(name)), edges: names.slice(1).map((name, index) => timed(`k${index + 1}`, names[index] ?? name, name)) });
}

/** Every ordered pair of `size` nodes joined, so that cycles are many. */
export function denseProjection(size: number): Projection {
  const names = ids(size);
  const edges = names.flatMap((from) => names.filter((to) => to !== from).map((to) => timed(`d-${from}-${to}`, from, to)));
  return buildProjection({ nodes: names.map((name) => node(name)), edges });
}

const text = (key: string, value: string): PropertyValue => ({ key, state: 'present', dataClass: 'text', text: value });

/** Nodes holding `key` as masked (m1, m2), unavailable (u1, u2) and present with one text (p1, p2), all joined to a hub, with the edges timed. */
export function valueProjection(key: string): Projection {
  const holders: [string, PropertyValue][] = [['m1', { key, state: 'masked' }], ['m2', { key, state: 'masked' }], ['u1', { key, state: 'unavailable' }], ['u2', { key, state: 'unavailable' }], ['p1', text(key, 'x')], ['p2', text(key, 'x')]];
  const nodes: ProjectionNode[] = [node('hub'), ...holders.map(([name, value]) => node(name, [value]))];
  return buildProjection({ nodes, edges: holders.map(([name], index) => timed(`v${index + 1}`, name, 'hub')) });
}

export const MASKED_PAIRS: readonly (readonly [string, string])[] = [['m1', 'm2'], ['u1', 'u2']];

/** Edges with no time, one of them an aggregate with no first or last time. */
export function untimedProjection(): Projection {
  return buildProjection({ nodes: ids(3).map((name) => node(name)), edges: [storedEdge('u1', 'n1', 'n2'), storedEdge('u2', 'n2', 'n3'), aggregate('n1', 'n3', 'none', exactMembers(2), [], false)] });
}

const transfer = (id: string, from: string, to: string): ProjectionEdge => ({
  ref: { form: 'via', sourceId: TEST_SOURCE, intermediary: elementRef(`t-${id}`), firstLeg: stored(`${id}-in`, 'leg-in'), secondLeg: stored(`${id}-out`, 'leg-out') },
  from: elementRef(from),
  to: elementRef(to),
  direction: 'directed',
  observedAt: AT,
  amount: { value: '10', unit: 'unit' },
});

const around = (incomplete: IncompleteLink[], extraEdges: ProjectionEdge[] = []): Projection =>
  buildProjection({
    nodes: ids(4).map((name) => node(name)),
    edges: [timed('b1', 'n1', 'n2'), timed('b2', 'n2', 'n3'), ...extraEdges],
    incompleteLinks: incomplete,
    coverage: { ...exactCoverage(2 + extraEdges.length), notRetrieved: { quality: 'lowerBound', value: incomplete.length, scope: 'not-retrieved' } },
  });

const pageCoverage: Coverage = { scope: 'page', retrieved: { quality: 'exact', value: 2, scope: 'page' }, notRetrieved: { quality: 'lowerBound', value: 12, scope: 'not-retrieved' }, uncounted: 1 };

/** Projections of the states every algorithm meets, built by hand in this package. */
export const contractProjections = {
  /** An intermediary node and both of its legs were read: one link carrying the intermediary and both legs. */
  twoLegLink: (): Projection => buildProjection({ nodes: ids(4).map((name) => node(name)), edges: [timed('b1', 'n1', 'n2'), transfer('x1', 'n3', 'n4')], coverage: exactCoverage(3) }),
  /** A page that holds the intermediary node and one leg only. */
  oneLeg: (): Projection => around([{ intermediary: elementRef('t-x2'), reasons: ['leg-missing'] }]),
  maskedLeg: (): Projection => around([{ intermediary: elementRef('t-x3'), reasons: ['leg-masked'] }]),
  unauthorizedLeg: (): Projection => around([{ intermediary: elementRef('t-x4'), reasons: ['leg-unauthorized'] }]),
  /** A partial page: coverage of the page with a lower bound of what was not retrieved, and an intermediary that was cut off. */
  partialPage: (): Projection => ({ ...around([{ intermediary: elementRef('t-x5'), reasons: ['page-partial', 'leg-missing'] }]), coverage: pageCoverage }),
  /** A folded edge with no member data, one with some, one with all of it. */
  aggregateNone: (): Projection => buildProjection({ nodes: ids(3).map((name) => node(name)), edges: [timed('a0', 'n1', 'n2'), aggregate('n2', 'n3', 'none', { quality: 'lowerBound', value: 4, scope: 'members' }, [])] }),
  aggregatePartial: (): Projection => buildProjection({ nodes: ids(3).map((name) => node(name)), edges: [timed('a0', 'n1', 'n2'), aggregate('n2', 'n3', 'partial', exactMembers(5), ['m1', 'm2'])] }),
  aggregateComplete: (): Projection => buildProjection({ nodes: ids(3).map((name) => node(name)), edges: [timed('a0', 'n1', 'n2'), aggregate('n2', 'n3', 'complete', exactMembers(2), ['m1', 'm2'])] }),
  /** Only folded edges without member data: nothing is left for an algorithm that needs the members. */
  aggregatesOnly: (): Projection => buildProjection({ nodes: ids(3).map((name) => node(name)), edges: [aggregate('n1', 'n2', 'none', exactMembers(3), []), aggregate('n2', 'n3', 'none', { quality: 'unknown', scope: 'members' }, [])] }),
  untimed: untimedProjection,
  ring: (): Projection => ringProjection(6),
};
