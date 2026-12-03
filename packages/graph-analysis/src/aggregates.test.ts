import type { CountLabel, Projection, ProjectionEdge } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisFaultError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from './testing/projections.ts';
import { degreeSample, memberDegreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const stored = (stableId: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });
const aggregate = (from: string, to: string, memberData: 'none' | 'partial' | 'complete', memberCount: CountLabel, members: readonly string[] = [], type = TEST_EDGE_TYPE): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: TEST_SOURCE, type, from: elementRef(from), to: elementRef(to) },
  from: elementRef(from),
  to: elementRef(to),
  direction: 'directed',
  memberCount,
  memberData,
  ...(members.length === 0 ? {} : { members: members.map((id) => ({ ref: stored(id) })) }),
});
const exact = (value: number): CountLabel => ({ quality: 'exact', value, scope: 'members' });
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([degreeSample, memberDegreeSample]) });
const run = (name: string, projection: Projection) => runner.run({ algorithm: name, version: '1.0.0', settings: { minDegree: 1 }, projection });
const nodes = ['a', 'b', 'c'].map((id) => node(id));

describe('an algorithm that needs no member data', () => {
  it('sees an aggregate as one edge with its reference and its member count, whatever its member data', async () => {
    const projection = buildProjection({ nodes, edges: [aggregate('a', 'b', 'none', { quality: 'lowerBound', value: 4, scope: 'members' }), aggregate('b', 'c', 'partial', exact(5), ['m1'])] });
    const seen: unknown[] = [];
    const spy = { ...degreeSample, run: async (...args: Parameters<typeof degreeSample.run>) => { seen.push(...args[0].edges.map((edge) => [edge.ref.form, edge.multiplicity])); return { findings: [] }; } };
    const result = await createAnalysisRunner({ registry: createAlgorithmRegistry([spy]) }).run({ algorithm: 'sample_degree', version: '1.0.0', projection });
    expect(seen).toEqual([['aggregate', { quality: 'lowerBound', value: 4, scope: 'members' }], ['aggregate', exact(5)]]);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it('gives the member count of an aggregate unchanged as its multiplicity, estimated or unknown included, and one for any other edge', async () => {
    const counts: CountLabel[] = [exact(2), { quality: 'estimated', value: 9, scope: 'members', observedAt: '2026-01-01T00:00:00Z' }, { quality: 'unknown', scope: 'members' }];
    const edges = [...counts.map((count, index) => aggregate('a', 'b', 'none', count, [], `kind-${index}`)), storedEdge('single', 'a', 'c')];
    const seen: CountLabel[] = [];
    const spy = { ...degreeSample, run: async (...args: Parameters<typeof degreeSample.run>) => { seen.push(...args[0].edges.map((edge) => edge.multiplicity)); return { findings: [] }; } };
    await createAnalysisRunner({ registry: createAlgorithmRegistry([spy]) }).run({ algorithm: 'sample_degree', version: '1.0.0', projection: buildProjection({ nodes, edges }) });
    expect(seen).toHaveLength(4);
    expect(seen).toEqual(expect.arrayContaining([...counts, { quality: 'exact', value: 1, scope: 'members' }]));
  });
});

describe('an algorithm that needs member data', () => {
  it('leaves out an aggregate whose member data is none or partial, counts it and returns a partial result', async () => {
    const projection = buildProjection({ nodes, edges: [storedEdge('e1', 'a', 'b'), aggregate('a', 'c', 'none', exact(3)), aggregate('b', 'c', 'partial', exact(5), ['m1'])] });
    const result = await run('sample_member_degree', projection);
    expect(result.completion).toEqual({ status: 'partial', notDone: [{ code: 'member-data-unavailable', count: { quality: 'exact', value: 2, scope: 'input' } }] });
    expect(result.skipped).toEqual([{ code: 'member-data-unavailable', count: { quality: 'exact', value: 2, scope: 'input' } }]);
    expect(result.findings.map((finding) => finding.payload)).toEqual([{ node: 'a', degree: 1 }, { node: 'b', degree: 1 }]);
  });

  it('replaces an aggregate with complete member data by its members, each citing its stored reference', async () => {
    const projection = buildProjection({ nodes, edges: [aggregate('a', 'b', 'complete', exact(2), ['m1', 'm2'])] });
    const result = await run('sample_member_degree', projection);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings[0]?.evidence).toEqual([stored('m1'), stored('m2')]);
    expect(result.findings[0]?.payload).toEqual({ node: 'a', degree: 2 });
  });

  it('refuses with member-data-unavailable, no findings and the count taken before the run, when no edge is left', async () => {
    const result = await run('sample_member_degree', buildProjection({ nodes, edges: [aggregate('a', 'b', 'none', exact(3))] }));
    expect(result.completion).toEqual({ status: 'refused', code: 'member-data-unavailable' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'member-data-unavailable', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('refuses with limit-edges when the members of a complete aggregate pass maxEdges, and never calls the algorithm', async () => {
    const members = ['m1', 'm2', 'm3', 'm4', 'm5'];
    const projection = buildProjection({ nodes, edges: [aggregate('a', 'b', 'complete', exact(5), members)] });
    const result = await runner.run({ algorithm: 'sample_member_degree', version: '1.0.0', settings: { minDegree: 1 }, projection, limits: { maxEdges: 2 } });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-edges' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it('runs a projection with no aggregates and no edges as complete', async () => {
    expect((await run('sample_member_degree', buildProjection({ nodes }))).completion).toEqual({ status: 'complete' });
  });
});

describe('a finding that cites a leg of an intermediary the projection does not hold', () => {
  it('is a fault', async () => {
    const leg = { form: 'stored' as const, sourceId: TEST_SOURCE, type: 'leg-one', from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId: 'l1' };
    const citing = { ...degreeSample, run: async () => ({ findings: [{ payload: {}, evidence: [leg], counts: [] }] }) };
    const projection = buildProjection({ nodes, incompleteLinks: [{ intermediary: elementRef('t'), reasons: ['leg-missing'] }] });
    await expect(createAnalysisRunner({ registry: createAlgorithmRegistry([citing]) }).run({ algorithm: 'sample_degree', version: '1.0.0', projection })).rejects.toThrow(AnalysisFaultError);
  });
});
