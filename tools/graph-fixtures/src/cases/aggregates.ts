import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { actorNode, coverageOf, exactCount, instantFrom, nothingBeyond, party, storedRef } from '../build.ts';
import { ROLES, SOURCE_ID, type CaseBuilder } from '../types.ts';

const pad = (value: number): string => String(value).padStart(3, '0');

/**
 * Five folded edges: one whose members were all read, one whose members were partly read, and three whose members were not read, with an exact, an
 * estimated and an unknown count. An estimate or an unknown count keeps the case's own retrieved count from being exact.
 */
export const aggregates: CaseBuilder = {
  name: 'aggregates',
  build(rng) {
    let memberId = 0;
    const members = (count: number): { ref: ReturnType<typeof storedRef>; observedAt: string }[] =>
      Array.from({ length: count }, () => {
        memberId += 1;
        return { ref: storedRef('LINKED', 'Party', 'Party', `e-${pad(memberId)}`), observedAt: instantFrom(rng) };
      });
    const base = (n: number): Pick<ProjectionEdge, 'from' | 'to' | 'direction' | 'role'> => ({ from: party(`p-${pad(n)}`), to: party(`p-${pad(n + 1)}`), direction: 'directed', role: ROLES.valueLink });
    const aggregateRef = (n: number) => ({ form: 'aggregate' as const, sourceId: SOURCE_ID, type: 'LINKED', from: party(`p-${pad(n)}`), to: party(`p-${pad(n + 1)}`) });

    const completeCount = rng.between(2, 4);
    const partialCount = rng.between(5, 8);
    const noneExact = rng.between(6, 40);
    const estimated = rng.between(50, 400);
    const estimatedAt = instantFrom(rng);
    const edges: ProjectionEdge[] = [
      { ref: aggregateRef(1), ...base(1), memberCount: exactCount(completeCount, 'members'), memberData: 'complete', members: members(completeCount) },
      { ref: aggregateRef(2), ...base(2), memberCount: exactCount(partialCount, 'members'), memberData: 'partial', members: members(2) },
      { ref: aggregateRef(3), ...base(3), memberCount: { quality: 'estimated', value: estimated, scope: 'members', observedAt: estimatedAt }, memberData: 'none' },
      { ref: aggregateRef(4), ...base(4), memberCount: { quality: 'unknown', scope: 'members' }, memberData: 'none' },
      { ref: aggregateRef(5), ...base(5), memberCount: exactCount(noneExact, 'members'), memberData: 'none' },
    ];
    const nodes = Array.from({ length: 6 }, (_, index) => actorNode(`p-${pad(index + 1)}`));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(completeCount, 'input'), exactCount(partialCount, 'input'), { quality: 'estimated', value: estimated, scope: 'input' }, { quality: 'unknown', scope: 'input' }, exactCount(noneExact, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    return {
      summary: 'Folded edges kept as aggregates: members all read, partly read and not read, with exact, estimated and unknown member counts.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: {
        coverage,
        aggregates: [
          { from: 'p-001', memberData: 'complete', memberCount: exactCount(completeCount, 'members'), listed: completeCount },
          { from: 'p-002', memberData: 'partial', memberCount: exactCount(partialCount, 'members'), listed: 2 },
          { from: 'p-003', memberData: 'none', memberCount: { quality: 'estimated', value: estimated, scope: 'members', observedAt: estimatedAt }, listed: 0 },
          { from: 'p-004', memberData: 'none', memberCount: { quality: 'unknown', scope: 'members' }, listed: 0 },
          { from: 'p-005', memberData: 'none', memberCount: exactCount(noneExact, 'members'), listed: 0 },
        ],
      },
    };
  },
};
