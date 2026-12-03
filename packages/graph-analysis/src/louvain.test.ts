import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnalysisResult, Projection } from '@neburyx-kit/contracts';
import { communityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import * as api from './index.ts';
import { LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION, louvainCommunities } from './index.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { runAlgorithmContract } from './testing/index.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([louvainCommunities]) });
const run = (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}): Promise<AnalysisResult> =>
  runner.run({ algorithm: LOUVAIN_COMMUNITIES_NAME, version: LOUVAIN_COMMUNITIES_VERSION, projection, settings: settings as never, limits });
const SEEDS = [1, 42, 4294967295] as const;
const exact = (value: number) => ({ quality: 'exact', value, scope: 'input' });

const caseNamed = (seed: number, name: string) => {
  const found = generate(seed, communityCases).cases.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`the generator has no ${name} case`);
  return found;
};
const membersOf = (result: AnalysisResult): string[][] =>
  result.findings.slice(1).map((finding) => ((finding.payload['members'] ?? []) as { stableId: string }[]).map((member) => member.stableId));

describe.each(SEEDS)('the cliques case at seed %i', (seed) => {
  const fixture = caseNamed(seed, 'community-cliques');
  const answer = fixture.expected.communities;

  it('is complete, with a summary and one finding for each clique, whose members are the case groups, in the order of the case', async () => {
    const result = await run(fixture.projection);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toHaveLength(1 + (answer?.groups.length ?? 0));
    expect(membersOf(result)).toEqual(answer?.groups);
    expect(result.findings.slice(1).map((finding) => finding.payload['community'])).toEqual(['c1', 'c2']);
    expect(result.findings.slice(1).map((finding) => finding.payload['size'])).toEqual((answer?.groups ?? []).map((group) => group.length));
  });

  it('states the summary: two communities, no singleton, the modularity of the case, and every edge as evidence in canonical order', async () => {
    const summary = (await run(fixture.projection)).findings[0];
    expect(summary?.payload).toMatchObject({ measure: 'louvain', seed: 0, resolution: 1, communities: 2, singletons: 0 });
    expect(Math.abs(Number(summary?.payload['modularity']) - (answer?.modularity ?? Number.NaN))).toBeLessThan(1e-9);
    expect(summary?.counts).toEqual([
      { name: 'nodes', count: exact(fixture.projection.nodes.length) },
      { name: 'edges', count: exact(fixture.projection.edges.length) },
      { name: 'communities', count: exact(2) },
      { name: 'singletons', count: exact(0) },
    ]);
    expect(summary?.evidence).toHaveLength(fixture.projection.edges.length);
  });

  it('cites, for each community, the edges inside it once, in canonical order', async () => {
    const result = await run(fixture.projection);
    const whole = (result.findings[0]?.evidence ?? []).map((ref) => JSON.stringify(ref));
    result.findings.slice(1).forEach((finding, index) => {
      const inside = new Set(answer?.groups[index] ?? []);
      const expected = fixture.projection.edges.filter((edge) => inside.has(edge.from.stableId) && inside.has(edge.to.stableId)).map((edge) => JSON.stringify(edge.ref));
      const cited = finding.evidence.map((ref) => JSON.stringify(ref));
      expect(cited).toEqual(whole.filter((key) => expected.includes(key)));
      expect(finding.counts).toEqual([
        { name: 'members', count: exact(inside.size) },
        { name: 'edges', count: exact(expected.length) },
      ]);
    });
  });
});

describe('an input with no counted edge', () => {
  it.each([
    ['nodes only', buildProjection({ nodes: [node('a'), node('b')] })],
    ['self-loops only', buildProjection({ nodes: [node('a')], edges: [storedEdge('l1', 'a', 'a')] })],
  ])('completes with no finding for %s', async (_label, projection) => {
    const result = await run(projection);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toEqual([]);
  });
});

describe('the entry and the dependency', () => {
  const folder = dirname(fileURLToPath(import.meta.url));
  const sources = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(directory, entry.name)) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [join(directory, entry.name)] : []));

  it('exports the algorithm with its name and version', () => {
    expect(Object.keys(api)).toEqual(expect.arrayContaining(['louvainCommunities', 'LOUVAIN_COMMUNITIES_NAME', 'LOUVAIN_COMMUNITIES_VERSION']));
    expect(louvainCommunities).toMatchObject({ kind: 'synchronous', name: 'louvain_communities', version: '1.0.0' });
  });

  it('imports graphology from one file only, which no entry loads', () => {
    const importers = sources(folder).filter((file) => /from 'graphology/.test(readFileSync(file, 'utf8')));
    expect(importers.map((file) => file.slice(folder.length + 1))).toEqual(['louvain-module.ts']);
  });

  it('passes the contract suite with default settings', () => runAlgorithmContract({ algorithm: louvainCommunities, settings: {} }));
});
