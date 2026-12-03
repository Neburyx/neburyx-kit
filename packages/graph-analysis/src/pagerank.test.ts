import type { Projection } from '@neburyx-kit/contracts';
import { centralityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { canonicalJson } from './canonical.ts';
import { AnalysisRequestError } from './errors.ts';
import { pagerank } from './pagerank.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { runAlgorithmContract } from './testing/index.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([pagerank]), clock: () => 0 });
const run = (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}) =>
  runner.run({ algorithm: 'pagerank', version: '1.0.0', projection, settings: settings as never, limits });
const SEEDS = [1, 42, 4294967295] as const;
const exact = (value: number) => ({ quality: 'exact', value, scope: 'input' });

interface RankedRow {
  readonly node: { readonly stableId: string };
  readonly rank: number;
  readonly score: number;
}

const finding = async (projection: Projection, settings: Record<string, unknown> = {}) => (await run(projection, settings)).findings[0];
const rowsOf = async (projection: Projection, settings: Record<string, unknown> = {}): Promise<RankedRow[]> => ((await finding(projection, settings))?.payload['ranking'] ?? []) as RankedRow[];

const caseNamed = (seed: number, name: string) => {
  const found = generate(seed, centralityCases).cases.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`the generator has no ${name} case`);
  return found;
};
const answersOf = (name: string, seed: number) => (caseNamed(seed, name).expected.centrality ?? []).filter((answer) => answer.measure === 'pagerank');

describe.each(SEEDS)('PageRank of the known cases at seed %i', (seed) => {
  it('gives every node of the ring 1/n, converged after one iteration, also when one iteration is all that is allowed', async () => {
    const ring = caseNamed(seed, 'centrality-ring');
    for (const answer of answersOf('centrality-ring', seed)) {
      const result = await finding(ring.projection, answer.settings);
      expect(result?.payload['converged'], JSON.stringify(answer.settings)).toBe(true);
      expect(result?.payload['iterations']).toBe(1);
      const ranking = result?.payload['ranking'] as RankedRow[];
      expect(ranking.map((row) => row.node.stableId)).toEqual(answer.rows.map((row) => row.node));
      ranking.forEach((row, index) => expect(row.score).toBeCloseTo(answer.rows[index]?.score ?? Number.NaN, 12));
    }
  });

  for (const name of ['centrality-star', 'centrality-mixed', 'centrality-dangling']) {
    it(`gives the stationary rows of ${name} for both ways of following the edges`, async () => {
      const fixture = caseNamed(seed, name);
      const answers = answersOf(name, seed).filter((answer) => answer.settings['tolerance'] !== undefined);
      expect(answers).toHaveLength(2);
      for (const answer of answers) {
        const result = await finding(fixture.projection, answer.settings);
        expect(result?.payload['converged'], `${name} ${JSON.stringify(answer.settings)}`).toBe(true);
        const ranking = result?.payload['ranking'] as RankedRow[];
        expect(ranking.map((row) => row.node.stableId)).toEqual(answer.rows.map((row) => row.node));
        ranking.forEach((row, index) => expect(Math.abs(row.score - (answer.rows[index]?.score ?? Number.NaN))).toBeLessThan(1e-12));
      }
    });
  }

  it('returns, without refusing, the scores after one iteration with converged false when one iteration is not enough', async () => {
    const star = caseNamed(seed, 'centrality-star');
    const answer = answersOf('centrality-star', seed).find((item) => item.settings['maxIterations'] === 1);
    const result = await finding(star.projection, answer?.settings ?? {});
    expect(result?.payload['converged']).toBe(false);
    expect(result?.payload['iterations']).toBe(1);
    const ranking = result?.payload['ranking'] as RankedRow[];
    expect(ranking.map((row) => row.node.stableId)).toEqual(answer?.rows.map((row) => row.node));
    ranking.forEach((row, index) => expect(Math.abs(row.score - (answer?.rows[index]?.score ?? Number.NaN))).toBeLessThan(1e-12));
  });

  it('gives scores of all the nodes that sum to 1 within the rounding of the rows, an isolated node holding its share', async () => {
    const dangling = caseNamed(seed, 'centrality-dangling');
    const answer = answersOf('centrality-dangling', seed).find((item) => item.settings['directed'] === true);
    const ranking = await rowsOf(dangling.projection, answer?.settings ?? {});
    expect(ranking).toHaveLength(dangling.projection.nodes.length);
    expect(Math.abs(ranking.reduce((sum, row) => sum + row.score, 0) - 1)).toBeLessThanOrEqual(ranking.length * 5e-13);
    expect(Math.min(...ranking.map((row) => row.score))).toBeGreaterThan(0);
  });
});

describe('the ranking of PageRank', () => {
  const ring = caseNamed(1, 'centrality-ring');

  it('breaks equal published scores by the canonical key, keeps the first n for top and counts nodes, edges and ranked', async () => {
    const result = await finding(ring.projection, { top: 3 });
    const ranking = result?.payload['ranking'] as RankedRow[];
    expect(ranking.map((row) => row.node.stableId)).toEqual(['p-000', 'p-001', 'p-002']);
    expect(ranking.map((row) => row.rank)).toEqual([1, 2, 3]);
    expect(result?.counts).toEqual([
      { name: 'nodes', count: exact(ring.projection.nodes.length) },
      { name: 'edges', count: exact(ring.projection.edges.length) },
      { name: 'ranked', count: exact(3) },
    ]);
    expect(new Set((result?.evidence ?? []).map((ref) => canonicalJson(ref))).size).toBe(ring.projection.edges.length);
  });

  it('echoes the effective damping, iteration cap and tolerance, defaults applied, and not top', async () => {
    const defaults = await finding(ring.projection);
    expect(defaults?.payload).toMatchObject({ directed: true, damping: 0.85, maxIterations: 100, tolerance: 1e-9 });
    const own = await finding(ring.projection, { damping: 0.5, maxIterations: 7, tolerance: 1e-6, top: 2 });
    expect(own?.payload).toMatchObject({ damping: 0.5, maxIterations: 7, tolerance: 1e-6 });
    expect(own?.payload).not.toHaveProperty('top');
  });

  it('gives the same bytes twice and when the nodes and edges are listed in another order', async () => {
    const mixed = caseNamed(1, 'centrality-mixed').projection;
    const reversed: Projection = { ...mixed, nodes: [...mixed.nodes].reverse(), edges: [...mixed.edges].reverse() };
    expect(serializeAnalysisResult(await run(mixed))).toBe(serializeAnalysisResult(await run(mixed)));
    expect(serializeAnalysisResult(await run(reversed))).toBe(serializeAnalysisResult(await run(mixed)));
  });

  it('completes with no finding for an input with no counted edge', async () => {
    const result = await run(buildProjection({ nodes: [node('a')], edges: [storedEdge('e1', 'a', 'a')] }));
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toEqual([]);
  });
});

describe('the settings of PageRank', () => {
  const code = async (settings: Record<string, unknown>): Promise<string | undefined> => {
    try {
      await run(buildProjection({ nodes: [node('a')] }), settings);
      return undefined;
    } catch (error) {
      return error instanceof AnalysisRequestError ? error.code : 'other';
    }
  };

  it('are refused with invalid-settings outside their ranges, and accepted at both ends of them', async () => {
    for (const bad of [{ damping: 0.005 }, { damping: 1 }, { maxIterations: 0 }, { maxIterations: 1001 }, { maxIterations: 1.5 }, { tolerance: 1e-16 }, { tolerance: 0.01 }, { top: 0 }, { directed: 'no' }, { unknown: 1 }]) {
      expect(await code(bad), JSON.stringify(bad)).toBe('invalid-settings');
    }
    for (const good of [{ damping: 0.01, maxIterations: 1, tolerance: 1e-15 }, { damping: 0.99, maxIterations: 1000, tolerance: 1e-3, directed: false, top: 2 }]) {
      expect(await code(good), JSON.stringify(good)).toBeUndefined();
    }
  });
});

describe('the contract suite', () => {
  it('passes for PageRank, which declares no path-length or cycle use', () => runAlgorithmContract({ algorithm: pagerank, settings: {} }));
});
