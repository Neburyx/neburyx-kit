import type { Projection } from '@neburyx-kit/contracts';
import { centralityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { CooperativeAlgorithm } from './algorithm.ts';
import { betweennessCentrality } from './betweenness.ts';
import { canonicalJson } from './canonical.ts';
import { degreeCentrality } from './degree.ts';
import { pagerank } from './pagerank.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const mixed = (() => {
  const found = generate(1, centralityCases).cases.find((entry) => entry.name === 'centrality-mixed');
  if (found === undefined) throw new Error('the generator has no centrality-mixed case');
  return found.projection;
})();
const reversed: Projection = { ...mixed, nodes: [...mixed.nodes].reverse(), edges: [...mixed.edges].reverse() };
const isLoop = (edge: Projection['edges'][number]) => edge.from.stableId === edge.to.stableId && edge.from.entityType === edge.to.entityType;

describe.each([degreeCentrality, betweennessCentrality, pagerank] as readonly CooperativeAlgorithm[])('$name: the evidence', (algorithm) => {
  it.each([
    ['as listed', mixed],
    ['in reverse', reversed],
  ])('cites each edge but a self-loop once, in canonical order, with the edges %s', async (_label, projection) => {
    const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([algorithm]), clock: () => 0 });
    const result = await runner.run({ algorithm: algorithm.name, version: '1.0.0', projection, settings: {}, limits: {} });
    const keys = (result.findings[0]?.evidence ?? []).map((ref) => canonicalJson(ref));
    const expected = projection.edges.filter((edge) => !isLoop(edge)).map((edge) => canonicalJson(edge.ref)).sort();
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).toEqual(expected);
  });
});
