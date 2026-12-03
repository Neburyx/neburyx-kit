import type { Coverage, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';
import { SOURCE_ID, type CaseBuilder } from '@neburyx-kit/graph-fixtures';

/** The answer a generated rapid-movement scenario was built to have, written from its parameters and never read back from the projection. */
export interface MovementAnswer {
  readonly delaySeconds: number;
  readonly window: { readonly windowStart: string; readonly windowEnd: string };
  readonly passThrough: readonly { readonly node: string; readonly moved: number; readonly inEdge: string; readonly outEdge: string }[];
  readonly quiet: readonly string[];
}

export const movementAnswers = new Map<string, MovementAnswer>();

const party = (id: string) => ({ sourceId: SOURCE_ID, entityType: 'Party', stableId: id });
export const unitOfCases = 'XU';

export function moveEdge(id: string, from: string, to: string, at: string, value: number, unit: string = unitOfCases): ProjectionEdge {
  return {
    ref: { form: 'stored', sourceId: SOURCE_ID, type: 'Sends', from: 'Party', to: 'Party', stableId: id },
    from: party(from),
    to: party(to),
    direction: 'directed',
    role: 'value-link',
    observedAt: at,
    amount: { value: String(value), unit },
  };
}

const clock = (second: number): string => `2031-06-10T12:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}Z`;

/** Hubs that pass value on within the delay, hubs that pass it on too late, and nodes that only receive. */
export const movementCase: CaseBuilder = {
  name: 'rapid-movement',
  build: (rng) => {
    const delaySeconds = 60;
    const tag = rng.hex(4);
    const passThrough = Array.from({ length: rng.between(2, 4) }, (_, index) => ({ node: `p${tag}${index}`, moved: 0, inEdge: `in-p${index}`, outEdge: `out-p${index}` }));
    const edges: ProjectionEdge[] = [];
    const answers = passThrough.map((hub, index) => {
      const received = rng.between(10, 500);
      const sent = rng.between(10, 500);
      edges.push(moveEdge(hub.inEdge, `src${index}`, hub.node, clock(index * 100), received));
      edges.push(moveEdge(hub.outEdge, hub.node, `dst${index}`, clock(index * 100 + rng.between(1, delaySeconds)), sent));
      return { ...hub, moved: Math.min(received, sent) };
    });
    const late = `late${tag}`;
    edges.push(moveEdge('in-late', 'srcL', late, clock(0), 100), moveEdge('out-late', late, 'dstL', clock(delaySeconds + 5), 100));
    const sink = `sink${tag}`;
    edges.push(moveEdge('in-sink', 'srcS', sink, clock(10), 70));
    const ids = new Set(edges.flatMap((edge) => [edge.from.stableId, edge.to.stableId]));
    const nodes: ProjectionNode[] = [...ids].map((id) => ({ ref: party(id), role: 'actor', values: [] }));
    const coverage: Coverage = { scope: 'input', retrieved: { quality: 'exact', value: edges.length, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
    movementAnswers.set(tag, { delaySeconds, window: { windowStart: '2031-06-10T00:00:00Z', windowEnd: '2031-06-10T23:59:59Z' }, passThrough: answers, quiet: [late, sink] });
    return { summary: 'hubs that pass value on within the delay, one that passes it on too late and one that only receives', projection: { coverage, nodes, edges, incompleteLinks: [] }, expected: { coverage } };
  },
};

/** The answer of the window scenario: what passes through inside the window, per unit, and what only passes outside it. */
export interface WindowedMovementAnswer {
  readonly window: { readonly windowStart: string; readonly windowEnd: string };
  readonly delaySeconds: number;
  readonly inside: { readonly node: string; readonly unit: string; readonly moved: number }[];
  readonly everything: { readonly node: string; readonly unit: string; readonly moved: number }[];
}
export const windowedMovementAnswers = new Map<string, WindowedMovementAnswer>();

const day = (date: string, second: number): string => `${date}T12:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}Z`;

/** A hub that passes value on inside the window and again, of the same unit, in a window before it; and a hub with two units, one that passes through and one that only arrives. */
export const windowedMovementCase: CaseBuilder = {
  name: 'rapid-movement-window',
  build: (rng) => {
    const tag = rng.hex(4);
    const hub = `w${tag}`;
    const mixed = `m${tag}`;
    const inside = rng.between(20, 90);
    const outsideOld = rng.between(20, 90);
    const first = rng.between(10, 60);
    const second = rng.between(10, 60);
    const edges: ProjectionEdge[] = [
      moveEdge('old-in', 'o1', hub, day('2031-05-01', 0), outsideOld),
      moveEdge('old-out', hub, 'o2', day('2031-05-01', 20), outsideOld),
      moveEdge('new-in', 'n1', hub, day('2031-06-10', 0), inside),
      moveEdge('new-out', hub, 'n2', day('2031-06-10', 20), inside),
      moveEdge('mix-in-a', 'm1', mixed, day('2031-06-10', 0), first, 'XU'),
      moveEdge('mix-out-a', mixed, 'm2', day('2031-06-10', 30), first, 'XU'),
      moveEdge('mix-in-b', 'm3', mixed, day('2031-06-10', 0), second, 'YU'),
      moveEdge('mix-out-b', mixed, 'm4', day('2031-06-10', 30), second + 1000, 'ZU'),
    ];
    const ids = new Set(edges.flatMap((edge) => [edge.from.stableId, edge.to.stableId]));
    const nodes: ProjectionNode[] = [...ids].map((id) => ({ ref: party(id), role: 'actor', values: [] }));
    const coverage: Coverage = { scope: 'input', retrieved: { quality: 'exact', value: edges.length, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
    const answer: WindowedMovementAnswer = {
      window: { windowStart: '2031-06-01T00:00:00Z', windowEnd: '2031-06-30T23:59:59Z' },
      delaySeconds: 60,
      inside: [{ node: hub, unit: unitOfCases, moved: inside }, { node: mixed, unit: unitOfCases, moved: first }].sort((left, right) => (left.node < right.node ? -1 : 1)),
      everything: [{ node: hub, unit: unitOfCases, moved: inside + outsideOld }, { node: mixed, unit: unitOfCases, moved: first }].sort((left, right) => (left.node < right.node ? -1 : 1)),
    };
    windowedMovementAnswers.set(tag, answer);
    return { summary: 'a hub that passes value on in two windows and a hub whose units differ', projection: { coverage, nodes, edges, incompleteLinks: [] }, expected: { coverage } };
  },
};
