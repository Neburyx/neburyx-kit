import type { Projection } from '@neburyx-kit/contracts';
import { centralityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRequestError } from './errors.ts';
import { canonicalJson } from './canonical.ts';
import { degreeCentrality } from './degree.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { runAlgorithmContract } from './testing/index.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([degreeCentrality]) });
const run = (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}) =>
  runner.run({ algorithm: 'degree_centrality', version: '1.0.0', projection, settings: settings as never, limits });
const SEEDS = [1, 42, 4294967295] as const;
const exact = (value: number) => ({ quality: 'exact', value, scope: 'input' });
const sortedKeys = (refs: readonly unknown[]): string[] => refs.map((ref) => canonicalJson(ref)).sort();

const settingsCode = async (settings: Record<string, unknown>): Promise<string | undefined> => {
  try {
    await run(buildProjection({ nodes: [node('a')] }), settings);
    return undefined;
  } catch (error) {
    return error instanceof AnalysisRequestError ? error.code : 'other';
  }
};

describe.each(SEEDS)('degree centrality of the star case at seed %i', (seed) => {
  const star = generate(seed, centralityCases).cases.find((entry) => entry.name === 'centrality-star');
  if (star === undefined) throw new Error('the generator has no centrality-star case');
  const answer = star.expected.centrality?.find((item) => item.measure === 'degree' && item.settings['rankBy'] === 'total');

  it('gives the rows of the expected answer, in rank order, with every bucket as an exact count of the input', async () => {
    const result = await run(star.projection);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toHaveLength(1);
    const ranking = (result.findings[0]?.payload['ranking'] ?? []) as { node: { stableId: string }; rank: number; score: number; in: unknown; out: unknown; undirected: unknown; total: unknown }[];
    expect(ranking.map((row) => ({ node: row.node.stableId, score: row.score, in: row.in, out: row.out, undirected: row.undirected, total: row.total }))).toEqual(
      (answer?.rows ?? []).map((row) => ({ node: row.node, score: row.score, in: exact(row.in ?? -1), out: exact(row.out ?? -1), undirected: exact(row.undirected ?? -1), total: exact(row.total ?? -1) })),
    );
    expect(ranking.map((row) => row.rank)).toEqual(ranking.map((_row, index) => index + 1));
  });

  it('cites every edge of the case once and counts nodes, edges and ranked entries', async () => {
    const finding = (await run(star.projection)).findings[0];
    expect(sortedKeys(finding?.evidence ?? [])).toEqual(sortedKeys(star.projection.edges.map((edge) => edge.ref)));
    expect(finding?.counts).toEqual([
      { name: 'nodes', count: exact(star.projection.nodes.length) },
      { name: 'edges', count: exact(star.projection.edges.length) },
      { name: 'ranked', count: exact(star.projection.nodes.length) },
    ]);
  });

  it('gives the same bytes twice', async () => {
    expect(serializeAnalysisResult(await run(star.projection))).toBe(serializeAnalysisResult(await run(star.projection)));
  });
});

describe('an input with no counted edge', () => {
  it('completes with no finding when there is no node, only nodes, or only self-loops', async () => {
    for (const projection of [buildProjection({ nodes: [] }), buildProjection({ nodes: [node('a'), node('b')] }), buildProjection({ nodes: [node('a')], edges: [storedEdge('e1', 'a', 'a')] })]) {
      const result = await run(projection);
      expect(result.completion).toEqual({ status: 'complete' });
      expect(result.findings).toEqual([]);
    }
  });

  it('is refused with limit-steps and no finding when the scan of self-loops cannot be paid for', async () => {
    const loops = buildProjection({ nodes: [node('a')], edges: [storedEdge('e1', 'a', 'a'), storedEdge('e2', 'a', 'a'), storedEdge('e3', 'a', 'a')] });
    const result = await run(loops, {}, { maxSteps: 3 });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(result.findings).toEqual([]);
    expect((await run(loops, {}, { maxSteps: 4 })).completion).toEqual({ status: 'complete' });
  });
});

describe('the settings of degree centrality', () => {
  it('are refused with invalid-settings for a top of 0, a bucket not listed and an unknown property', async () => {
    expect(await settingsCode({ top: 0 })).toBe('invalid-settings');
    expect(await settingsCode({ rankBy: 'between' })).toBe('invalid-settings');
    expect(await settingsCode({ unknown: 1 })).toBe('invalid-settings');
    expect(await settingsCode({ top: 1, rankBy: 'in' })).toBeUndefined();
  });
});

describe('the contract suite', () => {
  it('passes for degree centrality, which declares no path-length or cycle use', () => runAlgorithmContract({ algorithm: degreeCentrality, settings: {} }));
});

interface RankedRow {
  readonly node: { readonly stableId: string; readonly entityType: string };
  readonly rank: number;
  readonly score: number;
  readonly in: unknown;
  readonly out: unknown;
  readonly undirected: unknown;
  readonly total: unknown;
}

const rowsOf = async (projection: Projection, settings: Record<string, unknown> = {}): Promise<RankedRow[]> => {
  const result = await run(projection, settings);
  return (result.findings[0]?.payload['ranking'] ?? []) as RankedRow[];
};

describe.each(SEEDS)('degree centrality of the ring, chain and mixed cases at seed %i', (seed) => {
  for (const name of ['centrality-ring', 'centrality-chain', 'centrality-mixed']) {
    const fixture = generate(seed, centralityCases).cases.find((entry) => entry.name === name);
    if (fixture === undefined) throw new Error(`the generator has no ${name} case`);

    it(`gives the expected rows of ${name} for each bucket to rank by`, async () => {
      for (const answer of (fixture.expected.centrality ?? []).filter((item) => item.measure === 'degree')) {
        const ranking = await rowsOf(fixture.projection, answer.settings);
        expect(ranking.map((row) => ({ node: row.node.stableId, score: row.score, in: row.in, out: row.out, undirected: row.undirected, total: row.total })), JSON.stringify(answer.settings)).toEqual(
          answer.rows.map((row) => ({ node: row.node, score: row.score, in: exact(row.in ?? -1), out: exact(row.out ?? -1), undirected: exact(row.undirected ?? -1), total: exact(row.total ?? -1) })),
        );
      }
    });
  }
});

describe('the order of a ranking', () => {
  const mixed = generate(1, centralityCases).cases.find((entry) => entry.name === 'centrality-mixed');
  if (mixed === undefined) throw new Error('the generator has no centrality-mixed case');

  it('is by the bucket highest first, equal values by the canonical key, with each rank the position', async () => {
    for (const rankBy of ['total', 'in', 'out'] as const) {
      const ranking = await rowsOf(mixed.projection, { rankBy });
      const scores = ranking.map((row) => row.score);
      expect(scores).toEqual([...scores].sort((left, right) => right - left));
      ranking.forEach((row, index) => {
        expect(row.rank).toBe(index + 1);
        const next = ranking[index + 1];
        if (next !== undefined && next.score === row.score) expect(row.node.stableId < next.node.stableId).toBe(true);
      });
    }
  });

  it('keeps the first n entries for top, with ranked saying how many, and all of them for a top above the node count', async () => {
    const result = await run(mixed.projection, { top: 2 });
    const finding = result.findings[0];
    expect((finding?.payload['ranking'] as unknown[]).length).toBe(2);
    expect(finding?.counts).toEqual([
      { name: 'nodes', count: exact(mixed.projection.nodes.length) },
      { name: 'edges', count: exact(mixed.projection.edges.length - 1) },
      { name: 'ranked', count: exact(2) },
    ]);
    const all = await run(mixed.projection, { top: 100 });
    expect(all.findings[0]?.counts.find((item) => item.name === 'ranked')?.count).toEqual(exact(mixed.projection.nodes.length));
  });

  it('cites each edge but the self-loop once, in the input order, whatever top omits', async () => {
    const expected = sortedKeys(mixed.projection.edges.filter((edge) => !(edge.from.stableId === edge.to.stableId && edge.from.entityType === edge.to.entityType)).map((edge) => edge.ref));
    for (const settings of [{}, { top: 1 }]) {
      const finding = (await run(mixed.projection, settings)).findings[0];
      expect(sortedKeys(finding?.evidence ?? [])).toEqual(expected);
      expect(finding?.evidence.length).toBe(new Set(sortedKeys(finding?.evidence ?? [])).size);
    }
  });

  it('counts no self-loop, every parallel edge, and an undirected edge once for each end and in neither in nor out', async () => {
    const ranking = await rowsOf(mixed.projection);
    const of = (id: string) => ranking.find((row) => row.node.stableId === id);
    const copies = mixed.projection.edges.filter((edge) => edge.from.stableId === 'p-000' && edge.to.stableId === 'p-001').length;
    expect(of('p-000')?.out).toEqual(exact(copies));
    expect(of('p-002')).toMatchObject({ in: exact(0), out: exact(1), undirected: exact(1), total: exact(2) });
    expect(of('p-005')).toMatchObject({ total: exact(0), score: 0 });
  });

  it('gives the same bytes when the nodes and edges are listed in another order', async () => {
    const reversed: Projection = { ...mixed.projection, nodes: [...mixed.projection.nodes].reverse(), edges: [...mixed.projection.edges].reverse() };
    expect(serializeAnalysisResult(await run(reversed))).toBe(serializeAnalysisResult(await run(mixed.projection)));
  });
});

describe('two nodes with one stable ID and two entity types', () => {
  it('are two entries with their full references', async () => {
    const one = node('a');
    const other = { ...node('a'), ref: { ...node('a').ref, entityType: 'Other' } };
    const edge = { ...storedEdge('e1', 'a', 'a'), to: other.ref };
    const ranking = await rowsOf(buildProjection({ nodes: [one, other], edges: [edge] }));
    expect(ranking.map((row) => [row.node.entityType, row.out, row.in])).toEqual([
      ['Other', exact(0), exact(1)],
      [one.ref.entityType, exact(1), exact(0)],
    ]);
  });
});
