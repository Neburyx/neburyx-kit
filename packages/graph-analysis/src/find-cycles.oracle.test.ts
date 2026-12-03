import type { Projection } from '@neburyx-kit/contracts';
import { createRng } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { findCycles } from './find-cycles.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { oracle, projectionOf, randomGraph, randomTimedGraph } from './testing/cycle-oracle.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SEEDS = [1, 42, 4294967295, ...Array.from({ length: 50 }, (_, at) => 100 + at)];
const graphOf = (seed: number) => randomGraph(createRng(seed));
const timedGraphOf = (seed: number) => randomTimedGraph(createRng(seed), createRng((seed ^ 0x5bd1e995) >>> 0));

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([findCycles]) });
const foundBy = async (projection: Projection, settings: Record<string, unknown>, limits: Record<string, number>): Promise<string[]> =>
  (await runner.run({ algorithm: 'find_cycles', version: '1.0.0', settings, projection, limits })).findings.map((finding) =>
    finding.evidence.map((ref) => ('stableId' in ref ? ref.stableId : '')).sort().join('|'),
  );


describe('the cycles found, against an independent oracle', () => {
  it.each(SEEDS)('finds the same set of cycles, each once, as trying every ordering of every node set (seed %i)', async (seed) => {
    const graph = graphOf(seed);
    for (const bound of [2, 4, 6]) {
      const found = await foundBy(projectionOf(graph), { maxLength: bound }, { maxPathLength: 8 });
      expect(new Set(found).size).toBe(found.length);
      expect([...found].sort()).toEqual([...oracle(graph, bound)].sort());
    }
  });
});

describe('the scenarios the oracle runs on', () => {
  it('hold cycles of several lengths, so that agreement is not agreement on nothing', () => {
    const lengths = new Set(SEEDS.flatMap((seed) => [...oracle(graphOf(seed), 6)].map((name) => name.split('|').length)));
    expect([...lengths].sort()).toEqual(expect.arrayContaining([1, 2, 3, 4]));
    expect(SEEDS.filter((seed) => oracle(graphOf(seed), 6).size > 0).length).toBeGreaterThan(30);
  });
});

describe('the cycles whose times increase, against the oracle', () => {
  it.each(SEEDS)('finds the same set as testing every rotation of every cycle (seed %i)', async (seed) => {
    const graph = timedGraphOf(seed);
    for (const bound of [2, 4, 6]) {
      const found = await foundBy(projectionOf(graph), { maxLength: bound, increasingTime: true }, { maxPathLength: 8 });
      expect(new Set(found).size).toBe(found.length);
      expect([...found].sort()).toEqual([...oracle(graph, bound, true)].sort());
    }
  });

  it('holds cycles the rule keeps and cycles it removes, so that agreement is not agreement on nothing', () => {
    const kept = SEEDS.reduce((total, seed) => total + oracle(timedGraphOf(seed), 6, true).size, 0);
    const all = SEEDS.reduce((total, seed) => total + oracle(timedGraphOf(seed), 6).size, 0);
    expect(kept).toBeGreaterThan(20);
    expect(all).toBeGreaterThan(kept);
  });
});
