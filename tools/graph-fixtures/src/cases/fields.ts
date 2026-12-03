import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { actorNode, amountFrom, coverageOf, exactCount, instantFrom, nothingBeyond, party, storedEdge, storedRef } from '../build.ts';
import { ROLES, SOURCE_ID, type CaseBuilder } from '../types.ts';

/**
 * Every other projection field: a derived edge with its supporting reference, an undirected edge, two parallel stored edges between the same two
 * nodes, an edge valid between two instants, an aggregate observed between two instants, and one node the host gave no role.
 */
export const fields: CaseBuilder = {
  name: 'fields',
  build(rng) {
    const a = party('p-001');
    const b = party('p-002');
    const c = party('p-003');
    const d = party('p-004');
    const e = party('p-005');
    const supporting = storedRef('LINKED', 'Party', 'Party', 'e-001');
    const edges: ProjectionEdge[] = [
      { ...storedEdge('LINKED', a, b, 'e-001'), observedAt: instantFrom(rng) },
      {
        ref: { form: 'derived', sourceId: SOURCE_ID, ruleId: 'rule-linked-twice', ruleVersion: 1, from: a, to: c, supporting: [supporting] },
        from: a,
        to: c,
        direction: 'directed',
        role: ROLES.valueLink,
      },
      { ...storedEdge('LINKED', b, c, 'e-002'), direction: 'undirected' },
      { ...storedEdge('LINKED', c, d, 'e-003'), amount: amountFrom(rng), validFrom: '2031-02-01T00:00:00Z', validTo: '2031-03-01T00:00:00Z' },
      { ...storedEdge('LINKED', c, d, 'e-004'), amount: amountFrom(rng), observedAt: instantFrom(rng) },
      {
        ref: { form: 'aggregate', sourceId: SOURCE_ID, type: 'LINKED', from: a, to: d },
        from: a,
        to: d,
        direction: 'directed',
        role: ROLES.valueLink,
        observedFirst: '2031-04-01T00:00:00Z',
        observedLast: '2031-04-30T00:00:00Z',
        memberCount: exactCount(2, 'members'),
        memberData: 'complete',
        members: [
          { ref: storedRef('LINKED', 'Party', 'Party', 'e-005'), observedAt: '2031-04-02T00:00:00Z' },
          { ref: storedRef('LINKED', 'Party', 'Party', 'e-006'), observedAt: '2031-04-20T00:00:00Z' },
        ],
      },
    ];
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(1, 'input'), exactCount(1, 'input'), exactCount(1, 'input'), exactCount(1, 'input'), exactCount(2, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    return {
      summary: 'A derived edge, an undirected edge, parallel stored edges, an edge with a validity period, an aggregate with an observation period, and an unmapped node.',
      projection: { coverage, nodes: [actorNode('p-001'), actorNode('p-002'), actorNode('p-003'), actorNode('p-004'), { ref: e, values: [] }], edges, incompleteLinks: [] },
      expected: { coverage, unmappedNodes: ['p-005'] },
    };
  },
};
