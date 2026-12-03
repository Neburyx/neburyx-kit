import type { CountLabel, Coverage, EvidenceRef, ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';
import { SOURCE_ID, type CaseBuilder } from '@neburyx-kit/graph-fixtures';

/** The answer a generated fan scenario was built to have, written from its parameters and never read back from the projection. */
export interface FanAnswer {
  readonly hub: string;
  readonly senders: readonly string[];
  readonly receivers: readonly string[];
  readonly edgeIds: { readonly in: readonly string[]; readonly out: readonly string[] };
}

export const answers = new Map<string, FanAnswer>();

const party = (id: string) => ({ sourceId: SOURCE_ID, entityType: 'Party', stableId: id });
const edgeFor = (id: string, from: string, to: string, role: string): ProjectionEdge => ({
  ref: { form: 'stored', sourceId: SOURCE_ID, type: 'Sends', from: 'Party', to: 'Party', stableId: id },
  from: party(from),
  to: party(to),
  direction: 'directed',
  role,
});

/** One hub that several parties send to and that sends to several others, plus a decoy edge in another role and an undirected one. */
export const fanCase: CaseBuilder = {
  name: 'fan-hub',
  build: (rng) => {
    const inCount = rng.between(3, 6);
    const outCount = rng.between(2, 5);
    const senders = Array.from({ length: inCount }, (_, index) => `s${index}`);
    const receivers = Array.from({ length: outCount }, (_, index) => `r${index}`);
    const hub = `hub${rng.hex(4)}`;
    const edges = [
      ...senders.map((sender) => edgeFor(`in-${sender}`, sender, hub, 'value-link')),
      ...receivers.map((receiver) => edgeFor(`out-${receiver}`, hub, receiver, 'value-link')),
      edgeFor('decoy', 'x0', hub, 'other-role'),
      { ...edgeFor('plain', hub, 'x1', 'value-link'), direction: 'undirected' as const },
    ];
    const ids = [hub, 'x0', 'x1', ...senders, ...receivers];
    const nodes: ProjectionNode[] = ids.map((id) => ({ ref: party(id), role: 'actor', values: [] }));
    const coverage: Coverage = { scope: 'input', retrieved: { quality: 'exact', value: edges.length, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
    answers.set(hub, { hub, senders, receivers, edgeIds: { in: senders.map((sender) => `in-${sender}`), out: receivers.map((receiver) => `out-${receiver}`) } });
    return { summary: 'one hub with incoming and outgoing links, a decoy role and an undirected edge', projection: { coverage, nodes, edges, incompleteLinks: [] }, expected: { coverage } };
  },
};

/** The answer of the folded-edge scenario: the planted counts of the hub, from the scenario's parameters. */
export interface FoldedAnswer {
  readonly hub: string;
  readonly exactTotal: number;
  readonly lowerTotal: number;
  readonly viaLinks: number;
  readonly incomplete: number;
  /** The references the finding of the hub cites, written from the scenario: every folded edge but the one of count 0, and every `via` link. */
  readonly cited: readonly EvidenceRef[];
}
export const foldedAnswers = new Map<string, FoldedAnswer>();

const aggregateEdge = (kind: string, from: string, to: string, memberCount: CountLabel): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: SOURCE_ID, type: kind, from: party(from), to: party(to) },
  from: party(from),
  to: party(to),
  direction: 'directed',
  role: 'value-link',
  memberCount,
  memberData: 'none',
});

/** One hub fed by an exact folded edge, a lower-bound one, an estimated one, an unknown one, one of count 0, `via` links and single edges, with incomplete links beside it. */
export const foldedFanCase: CaseBuilder = {
  name: 'fan-folded-hub',
  build: (rng) => {
    const hub = `hub${rng.hex(4)}`;
    const exactTotal = rng.between(2, 9);
    const lowerTotal = rng.between(1, 9);
    const viaLinks = rng.between(1, 3);
    const incomplete = rng.between(1, 3);
    const counted = (value: number, quality: 'exact' | 'lowerBound') => ({ quality, value, scope: 'members' }) as const;
    const edges: ProjectionEdge[] = [
      aggregateEdge('Folded', 'fa', hub, counted(exactTotal, 'exact')),
      aggregateEdge('Folded', 'fb', hub, counted(lowerTotal, 'lowerBound')),
      aggregateEdge('Folded', 'fz', hub, counted(0, 'exact')),
      aggregateEdge('Folded', 'fe', hub, { quality: 'estimated', value: rng.between(1, 9), scope: 'members' }),
      aggregateEdge('Folded', 'fu', hub, { quality: 'unknown', scope: 'members' }),
      ...Array.from({ length: viaLinks }, (_, index) => ({
        ref: { form: 'via' as const, sourceId: SOURCE_ID, intermediary: { sourceId: SOURCE_ID, entityType: 'Relay', stableId: `v${index}` }, firstLeg: { form: 'stored' as const, sourceId: SOURCE_ID, type: 'Leg', from: 'Party', to: 'Relay', stableId: `vi${index}` }, secondLeg: { form: 'stored' as const, sourceId: SOURCE_ID, type: 'Leg', from: 'Relay', to: 'Party', stableId: `vo${index}` } },
        from: party(`fv${index}`),
        to: party(hub),
        direction: 'directed' as const,
        role: 'value-link',
      })),
    ];
    const nodes: ProjectionNode[] = [hub, 'fa', 'fb', 'fz', 'fe', 'fu', ...Array.from({ length: viaLinks }, (_, index) => `fv${index}`)].map((id) => ({ ref: party(id), role: 'actor', values: [] }));
    const incompleteLinks = Array.from({ length: incomplete }, (_, index) => ({ intermediary: { sourceId: SOURCE_ID, entityType: 'Relay', stableId: `gap${index}` }, reasons: ['leg-missing' as const] }));
    const coverage: Coverage = { scope: 'input', retrieved: { quality: 'unknown', scope: 'input' }, notRetrieved: { quality: 'lowerBound', value: incomplete, scope: 'not-retrieved' }, uncounted: 0 };
    foldedAnswers.set(hub, { hub, exactTotal, lowerTotal, viaLinks, incomplete, cited: edges.filter((edge) => !('memberCount' in edge && edge.memberCount.quality === 'exact' && edge.memberCount.value === 0)).map((edge) => edge.ref) });
    return { summary: 'one hub with folded edges of several qualities, links through two legs and incomplete links', projection: { coverage, nodes, edges, incompleteLinks }, expected: { coverage } };
  },
};

/** The answer of the windowed scenario: how many links of the hub fall inside the window and how many are older. */
export interface BurstAnswer {
  readonly hub: string;
  readonly inside: readonly string[];
  readonly outside: readonly string[];
  readonly window: { readonly windowStart: string; readonly windowEnd: string };
}
export const burstAnswers = new Map<string, BurstAnswer>();

/** One hub that a burst of parties sends to inside a window, after older links from other parties outside it. */
export const burstCase: CaseBuilder = {
  name: 'fan-burst-hub',
  build: (rng) => {
    const hub = `hub${rng.hex(4)}`;
    const inside = Array.from({ length: rng.between(3, 6) }, (_, index) => `b${index}`);
    const outside = Array.from({ length: rng.between(1, 4) }, (_, index) => `o${index}`);
    const day = () => String(rng.between(10, 20)).padStart(2, '0');
    const timed = (id: string, at: string): ProjectionEdge => ({ ...edgeFor(`t-${id}`, id, hub, 'value-link'), observedAt: at });
    const edges = [...inside.map((id) => timed(id, `2031-06-${day()}T12:00:00Z`)), ...outside.map((id) => timed(id, `2029-0${rng.between(1, 9)}-${day()}T12:00:00Z`))];
    const nodes: ProjectionNode[] = [hub, ...inside, ...outside].map((id) => ({ ref: party(id), role: 'actor', values: [] }));
    const coverage: Coverage = { scope: 'input', retrieved: { quality: 'exact', value: edges.length, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
    burstAnswers.set(hub, { hub, inside: inside.map((id) => `t-${id}`), outside: outside.map((id) => `t-${id}`), window: { windowStart: '2031-06-01T00:00:00Z', windowEnd: '2031-06-30T23:59:59Z' } });
    return { summary: 'one hub with a burst of links inside a window and older links outside it', projection: { coverage, nodes, edges, incompleteLinks: [] }, expected: { coverage } };
  },
};
