import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import * as memberData from './member-data.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from './testing/projections.ts';
import { memberDegreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

vi.mock('./member-data.ts', async (original) => {
  const actual = await original<typeof import('./member-data.ts')>();
  return { ...actual, withMemberData: vi.fn(actual.withMemberData) };
});

const LARGE = 200_000;
const stored = (stableId: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });
const folded = (members: number): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: elementRef('a'), to: elementRef('b') },
  from: elementRef('a'),
  to: elementRef('b'),
  direction: 'directed',
  memberCount: { quality: 'exact', value: members, scope: 'members' },
  memberData: 'complete',
  members: Array.from({ length: members }, (_, index) => ({ ref: stored(`m${index}`) })),
});
const nodes = [node('a'), node('b')];
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([memberDegreeSample]) });
const run = (projection: ReturnType<typeof buildProjection>, limits?: object) => runner.run({ algorithm: 'sample_member_degree', version: '1.0.0', settings: { minDegree: 1 }, projection, ...(limits === undefined ? {} : { limits }) });

describe('listing the members of folded edges', () => {
  it('counts the listed members of complete folded edges, and the other edges, without building the list', () => {
    const input = { nodes: [], edges: [storedEdge('s', 'a', 'b'), folded(3), { ...folded(2), memberData: 'partial' as const }].map((edge) => ({ ...edge, id: 'x', multiplicity: { quality: 'exact', value: 1, scope: 'members' } as const })), incompleteLinks: [] };
    expect(memberData.expandedEdgeCount(input)).toBe(4);
  });

  it('lists a member list too large to pass as call arguments without a RangeError', () => {
    const prepared = { nodes: [], edges: [{ ...folded(LARGE), id: 'big', multiplicity: { quality: 'exact', value: LARGE, scope: 'members' } as const }], incompleteLinks: [] };
    const { input, leftOut } = memberData.withMemberData(prepared);
    expect(input.edges).toHaveLength(LARGE);
    expect(leftOut).toBe(0);
  });

  it('refuses with limit-edges and no findings, and never builds the list, when the outer edges fit but the members do not', async () => {
    const calls = vi.mocked(memberData.withMemberData);
    calls.mockClear();
    const result = await run(buildProjection({ nodes, edges: [folded(LARGE)] }), { maxEdges: 10_000 });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-edges' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(calls).not.toHaveBeenCalled();
  });

  it('runs a folded edge whose members fit the limit', async () => {
    const result = await run(buildProjection({ nodes, edges: [folded(40)] }), { maxEdges: 40 });
    expect(result.completion).toEqual({ status: 'complete' });
  });
});
