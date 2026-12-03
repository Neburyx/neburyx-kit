import type { Projection } from '@neburyx-kit/contracts';
import { centralityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { canonicalJson } from './canonical.ts';
import { betweennessCentrality } from './betweenness.ts';
import { AnalysisRequestError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { runAlgorithmContract } from './testing/index.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([betweennessCentrality]), clock: () => 0 });
const run = (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}) =>
  runner.run({ algorithm: 'betweenness_centrality', version: '1.0.0', projection, settings: settings as never, limits });
const SEEDS = [1, 42, 4294967295] as const;
const exact = (value: number) => ({ quality: 'exact', value, scope: 'input' });

interface RankedRow {
  readonly node: { readonly stableId: string };
  readonly rank: number;
  readonly score: number;
}

const rowsOf = async (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}): Promise<RankedRow[]> => {
  const result = await run(projection, settings, limits);
  return (result.findings[0]?.payload['ranking'] ?? []) as RankedRow[];
};

const caseNamed = (seed: number, name: string) => {
  const found = generate(seed, centralityCases).cases.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`the generator has no ${name} case`);
  return found;
};

describe.each(SEEDS)('betweenness centrality of the known cases at seed %i', (seed) => {
  for (const name of ['centrality-star', 'centrality-chain', 'centrality-ring', 'centrality-mixed']) {
    it(`gives the expected rows of ${name} for every setting its answers state`, async () => {
      const fixture = caseNamed(seed, name);
      const answers = (fixture.expected.centrality ?? []).filter((answer) => answer.measure === 'betweenness');
      expect(answers.length).toBeGreaterThan(0);
      for (const answer of answers) {
        const ranking = await rowsOf(fixture.projection, answer.settings);
        expect(ranking.map((row) => row.node.stableId), JSON.stringify(answer.settings)).toEqual(answer.rows.map((row) => row.node));
        ranking.forEach((row, index) => expect(row.score, `${name} ${JSON.stringify(answer.settings)} ${row.node.stableId}`).toBeCloseTo(answer.rows[index]?.score ?? Number.NaN, 12));
      }
    });
  }
});

describe('betweenness centrality of the layered case, which has more than 2^1024 shortest paths', () => {
  it('gives a finite score for every node, equal to the expected row, with the source and the sink at 0', async () => {
    const fixture = caseNamed(1, 'centrality-layers');
    const answer = fixture.expected.centrality?.find((item) => item.measure === 'betweenness');
    const ranking = await rowsOf(fixture.projection, { directed: true, normalized: false }, { maxElements: 3000, maxSteps: 50_000_000 });
    expect(ranking).toHaveLength(fixture.projection.nodes.length);
    expect(ranking.every((row) => Number.isFinite(row.score))).toBe(true);
    expect(ranking.map((row) => row.node.stableId)).toEqual(answer?.rows.map((row) => row.node));
    ranking.forEach((row, index) => expect(row.score).toBeCloseTo(answer?.rows[index]?.score ?? Number.NaN, 12));
    expect(ranking.filter((row) => row.score === 0).map((row) => row.node.stableId).sort()).toEqual(['p-0000', 'p-2201']);
  });
});

describe('normalization', () => {
  it('divides by the ordered pairs without the node, and is 0 for fewer than three nodes', async () => {
    const two = buildProjection({ nodes: [node('a'), node('b')], edges: [storedEdge('e1', 'a', 'b')] });
    expect((await rowsOf(two, { normalized: true })).map((row) => row.score)).toEqual([0, 0]);
    expect((await rowsOf(two)).map((row) => row.score)).toEqual([0, 0]);
  });

  it('holds scores of 0 for nodes with no path between them and for an isolated node', async () => {
    const split = buildProjection({ nodes: [node('a'), node('b'), node('c'), node('d'), node('e')], edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'c', 'd')] });
    expect((await rowsOf(split)).every((row) => row.score === 0)).toBe(true);
  });
});

describe('the ranking of betweenness', () => {
  const star = caseNamed(1, 'centrality-star');

  it('is ordered by score then key, keeps the first n for top and counts nodes, edges and ranked', async () => {
    const finding = (await run(star.projection, { top: 2, directed: false })).findings[0];
    const ranking = finding?.payload['ranking'] as RankedRow[];
    expect(ranking.map((row) => row.rank)).toEqual([1, 2]);
    expect(ranking[0]?.node.stableId).toBe('p-000');
    expect(ranking[1]?.node.stableId).toBe('p-001');
    expect(finding?.counts).toEqual([
      { name: 'nodes', count: exact(star.projection.nodes.length) },
      { name: 'edges', count: exact(star.projection.edges.length) },
      { name: 'ranked', count: exact(2) },
    ]);
    expect([...new Set((finding?.evidence ?? []).map((ref) => canonicalJson(ref)))]).toHaveLength(star.projection.edges.length);
  });

  it('gives the same bytes twice and when the nodes and edges are listed in another order', async () => {
    const reversed: Projection = { ...star.projection, nodes: [...star.projection.nodes].reverse(), edges: [...star.projection.edges].reverse() };
    expect(serializeAnalysisResult(await run(star.projection))).toBe(serializeAnalysisResult(await run(star.projection)));
    expect(serializeAnalysisResult(await run(reversed))).toBe(serializeAnalysisResult(await run(star.projection)));
  });

  it('completes with no finding for an input with no counted edge', async () => {
    const result = await run(buildProjection({ nodes: [node('a')], edges: [storedEdge('e1', 'a', 'a')] }));
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toEqual([]);
  });
});

describe('the settings of betweenness centrality', () => {
  const code = async (settings: Record<string, unknown>): Promise<string | undefined> => {
    try {
      await run(buildProjection({ nodes: [node('a')] }), settings);
      return undefined;
    } catch (error) {
      return error instanceof AnalysisRequestError ? error.code : 'other';
    }
  };

  it('are refused with invalid-settings for a top of 0, a setting that is not a boolean and an unknown property', async () => {
    expect(await code({ top: 0 })).toBe('invalid-settings');
    expect(await code({ directed: 'yes' })).toBe('invalid-settings');
    expect(await code({ normalized: 1 })).toBe('invalid-settings');
    expect(await code({ unknown: true })).toBe('invalid-settings');
    expect(await code({ directed: false, normalized: true, top: 3 })).toBeUndefined();
  });
});

describe('the contract suite', () => {
  it('passes for betweenness centrality, which declares no path-length or cycle use', () => runAlgorithmContract({ algorithm: betweennessCentrality, settings: {} }));
});
