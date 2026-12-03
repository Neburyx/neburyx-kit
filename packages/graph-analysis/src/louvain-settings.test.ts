import type { AnalysisResult, ElementRef, Projection } from '@neburyx-kit/contracts';
import { communityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRequestError } from './errors.ts';
import { LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION, louvainCommunities } from './index.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { TEST_EDGE_TYPE, TEST_SOURCE, buildProjection } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([louvainCommunities]) });
const run = (projection: Projection, settings: Record<string, unknown> = {}): Promise<AnalysisResult> =>
  runner.run({ algorithm: LOUVAIN_COMMUNITIES_NAME, version: LOUVAIN_COMMUNITIES_VERSION, projection, settings: settings as never, limits: {} });
const SEEDS = [1, 42, 4294967295] as const;

const caseNamed = (seed: number, name: string) => {
  const found = generate(seed, communityCases).cases.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`the generator has no ${name} case`);
  return found;
};
const groupsOf = (result: AnalysisResult): string[][] => result.findings.slice(1).map((finding) => ((finding.payload['members'] ?? []) as { stableId: string }[]).map((member) => member.stableId));
const code = async (settings: Record<string, unknown>): Promise<string | undefined> => {
  try {
    await run(buildProjection({ nodes: [] }), settings);
    return undefined;
  } catch (error) {
    return error instanceof AnalysisRequestError ? error.code : 'other';
  }
};

describe('the settings', () => {
  it('are refused with invalid-settings outside their ranges, of the wrong type or unknown', async () => {
    for (const bad of [{ seed: -1 }, { seed: 1.5 }, { seed: 4294967296 }, { seed: '1' }, { resolution: 0.05 }, { resolution: 10.5 }, { top: 0 }, { top: 1.5 }, { top: '2' }, { directed: true }, { unknown: 1 }]) {
      expect(await code(bad), JSON.stringify(bad)).toBe('invalid-settings');
    }
  });

  it('are accepted at both ends of their ranges', async () => {
    for (const good of [{ seed: 0, resolution: 0.1, top: 1 }, { seed: 4294967295, resolution: 10, top: 1000 }]) expect(await code(good), JSON.stringify(good)).toBeUndefined();
    const result = await run(caseNamed(1, 'community-cliques').projection, { seed: 4294967295, resolution: 10, top: 1000 });
    expect(result.completion).toEqual({ status: 'complete' });
  });
});

describe.each(SEEDS)('determinism at generator seed %i', (seed) => {
  it('gives the same bytes twice and for the nodes and edges listed in reverse, for every community case', async () => {
    for (const fixture of generate(seed, communityCases).cases) {
      const { projection } = fixture;
      const reversed: Projection = { ...projection, nodes: [...projection.nodes].reverse(), edges: [...projection.edges].reverse() };
      const first = serializeAnalysisResult(await run(projection, { seed: 7 }));
      expect(serializeAnalysisResult(await run(projection, { seed: 7 })), fixture.name).toBe(first);
      expect(serializeAnalysisResult(await run(reversed, { seed: 7 })), fixture.name).toBe(first);
    }
  });

  it.each([0, 1, 7, 4294967295])('finds the expected partition of the sizes case with algorithm seed %i, and echoes the seed', async (algorithmSeed) => {
    const fixture = caseNamed(seed, 'community-sizes');
    const result = await run(fixture.projection, { seed: algorithmSeed });
    expect(groupsOf(result)).toEqual(fixture.expected.communities?.groups);
    expect(result.findings[0]?.payload['seed']).toBe(algorithmSeed);
    expect(Math.abs(Number(result.findings[0]?.payload['modularity']) - (fixture.expected.communities?.modularity ?? Number.NaN))).toBeLessThan(1e-9);
  });

  it('orders communities largest first, with ids c1, c2 in that order and as many members listed as the size says', async () => {
    const result = await run(caseNamed(seed, 'community-sizes').projection);
    const sizes = result.findings.slice(1).map((finding) => finding.payload['size'] as number);
    expect(sizes).toEqual([...sizes].sort((left, right) => right - left));
    expect(result.findings.slice(1).map((finding) => finding.payload['community'])).toEqual(sizes.map((_, index) => `c${index + 1}`));
    result.findings.slice(1).forEach((finding) => expect((finding.payload['members'] as unknown[]).length).toBe(finding.payload['size']));
  });

  it('keeps the first community for top 1, leaves the summary unchanged and keeps all for a top above their number', async () => {
    const fixture = caseNamed(seed, 'community-sizes');
    const all = await run(fixture.projection);
    const one = await run(fixture.projection, { top: 1 });
    expect(one.findings).toHaveLength(2);
    expect(one.findings[0]).toEqual(all.findings[0]);
    expect(one.findings[1]).toEqual(all.findings[1]);
    expect((await run(fixture.projection, { top: 50 })).findings).toEqual(all.findings);
  });

  it('counts parallel, reciprocal and mixed-direction edges, drops the self-loop and leaves the node with no edge alone', async () => {
    const fixture = caseNamed(seed, 'community-mixed');
    const result = await run(fixture.projection);
    const summary = result.findings[0];
    expect(groupsOf(result)).toEqual(fixture.expected.communities?.groups);
    expect(Math.abs(Number(summary?.payload['modularity']) - (fixture.expected.communities?.modularity ?? Number.NaN))).toBeLessThan(1e-9);
    expect(summary?.payload['singletons']).toBe(fixture.expected.communities?.singletons);
    expect(summary?.counts.find((item) => item.name === 'edges')?.count).toEqual({ quality: 'exact', value: fixture.projection.edges.length - 1, scope: 'input' });
    const loop = fixture.projection.edges.find((edge) => edge.ref.form === 'stored' && edge.ref.stableId === 'e-loop');
    expect(JSON.stringify(result.findings.flatMap((finding) => finding.evidence))).not.toContain(JSON.stringify(loop?.ref));
  });
});

describe('two nodes with one stable ID and different entity types', () => {
  const ref = (type: string, stableId: string): ElementRef => ({ sourceId: TEST_SOURCE, entityType: type, stableId });
  const link = (type: string, id: string, from: string, to: string) => ({
    ref: { form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: type, to: type, stableId: id },
    from: ref(type, from),
    to: ref(type, to),
    direction: 'directed' as const,
  });

  it('are two nodes of the result', async () => {
    const projection = buildProjection({
      nodes: ['x', 'y'].flatMap((id) => ['kind-a', 'kind-b'].map((type) => ({ ref: ref(type, id), role: 'actor', values: [] }))),
      edges: [link('kind-a', 'e-a', 'x', 'y'), link('kind-b', 'e-b', 'x', 'y')],
    });
    const result = await run(projection);
    expect(result.findings).toHaveLength(3);
    expect(result.findings[0]?.payload).toMatchObject({ communities: 2, singletons: 0 });
    expect(result.findings.slice(1).map((finding) => (finding.payload['members'] as ElementRef[]).map((member) => member.entityType))).toEqual([['kind-a', 'kind-a'], ['kind-b', 'kind-b']]);
  });
});
