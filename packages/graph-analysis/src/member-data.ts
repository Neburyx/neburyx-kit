import type { AnalysisInput, PreparedEdge } from './algorithm.ts';
import { evidenceKey } from './prepare.ts';

const ONE_RELATIONSHIP = { quality: 'exact', value: 1, scope: 'members' } as const;

function memberEdges(aggregate: Extract<PreparedEdge, { memberData: unknown }>): PreparedEdge[] {
  return (aggregate.members ?? []).map((member) => ({
    id: evidenceKey(member.ref),
    ref: member.ref,
    from: aggregate.from,
    to: aggregate.to,
    direction: aggregate.direction,
    ...(aggregate.role === undefined ? {} : { role: aggregate.role }),
    ...(member.observedAt === undefined ? {} : { observedAt: member.observedAt }),
    ...(member.validFrom === undefined ? {} : { validFrom: member.validFrom }),
    ...(member.validTo === undefined ? {} : { validTo: member.validTo }),
    ...(member.amount === undefined ? {} : { amount: member.amount }),
    ...(member.values === undefined ? {} : { values: member.values }),
    multiplicity: ONE_RELATIONSHIP,
  }));
}

/**
 * The input for an algorithm that needs the physical members of every folded edge: an aggregate whose member data is complete is replaced by its listed
 * members (each citing its stored reference), and one whose member data is none or partial is left out and counted. The order of the edges stays fixed.
 */
export function withMemberData(input: AnalysisInput): { readonly input: AnalysisInput; readonly leftOut: number } {
  let leftOut = 0;
  const edges: PreparedEdge[] = [];
  for (const edge of input.edges) {
    if (!('memberData' in edge)) edges.push(edge);
    else if (edge.memberData === 'complete') edges.push(...memberEdges(edge));
    else leftOut += 1;
  }
  edges.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return { input: { ...input, edges }, leftOut };
}
