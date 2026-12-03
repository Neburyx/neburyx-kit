import type { Projection } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { contractProjections, valueProjection } from './testing/contract-projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([degreeSample]) });
const run = (projection: Projection) => runner.run({ algorithm: 'sample_degree', version: '1.0.0', projection });
const unique = (items: readonly string[]): string[] => [...new Set(items)].sort();

/** What a projection states about itself, with the sizes left out: the parts a hand-built state and a generated case must agree on. */
const shape = (projection: Projection) => ({
  coverage: { scope: projection.coverage.scope, retrieved: projection.coverage.retrieved.quality, notRetrieved: projection.coverage.notRetrieved.quality },
  forms: unique(projection.edges.map((edge) => edge.ref.form)),
  memberData: unique(projection.edges.flatMap((edge) => ('memberData' in edge ? [edge.memberData] : []))),
  memberCounts: unique(projection.edges.flatMap((edge) => ('memberCount' in edge ? [edge.memberCount.quality] : []))),
  reasons: unique(projection.incompleteLinks.flatMap((link) => link.reasons)),
  values: unique(projection.nodes.flatMap((item) => (item.values ?? []).map((value) => value.state))),
});

const cases = generate(1, defaultCases).cases;
const generated = (name: string): Projection => {
  const found = cases.find((fixture) => fixture.name === name);
  if (found === undefined) throw new Error(`the generator has no case ${name}`);
  return found.projection;
};
const incompleteLinks = async (projection: Projection): Promise<number> => {
  const entry = (await run(projection)).skipped.find((skip) => skip.code === 'incomplete-link');
  return entry?.count.quality === 'exact' ? entry.count.value : 0;
};

const links = [
  ['intermediary-leg-missing', 'oneLeg'],
  ['intermediary-leg-masked', 'maskedLeg'],
  ['intermediary-leg-unauthorized', 'unauthorizedLeg'],
  ['intermediary-page-partial', 'partialPage'],
] as const;

describe('the hand-built contract projections and the fixture generator', () => {
  it.each(links)('agree on %s and %s: coverage, the reason, the count of incomplete links and the skip the runner writes', async (caseName, stateName) => {
    const theirs = generated(caseName);
    const ours = contractProjections[stateName]();
    expect(shape(ours).coverage).toEqual(shape(theirs).coverage);
    expect(shape(ours).reasons).toEqual(expect.arrayContaining(shape(theirs).reasons));
    expect(ours.incompleteLinks).toHaveLength(theirs.incompleteLinks.length);
    expect(await incompleteLinks(ours)).toBe(await incompleteLinks(theirs));
  });

  it('agree that a link through two legs is read as complete, with no incomplete link and exact coverage', async () => {
    const theirs = generated('intermediary-complete');
    const ours = contractProjections.twoLegLink();
    expect(theirs.edges.some((edge) => edge.ref.form === 'via')).toBe(true);
    expect(ours.edges.some((edge) => edge.ref.form === 'via')).toBe(true);
    expect(shape(ours).coverage.notRetrieved).toBe(shape(theirs).coverage.notRetrieved);
    expect(await incompleteLinks(ours)).toBe(await incompleteLinks(theirs));
  });

  it('agree on the member-data states and member count qualities of folded edges', () => {
    const theirs = shape(generated('aggregates'));
    const states = ['aggregateNone', 'aggregatePartial', 'aggregateComplete'] as const;
    const ours = states.map((state) => shape(contractProjections[state]()));
    expect(unique(ours.flatMap((item) => item.memberData))).toEqual(['complete', 'none', 'partial']);
    for (const item of ours) {
      expect(item.forms).toEqual(expect.arrayContaining(['aggregate']));
      expect(theirs.memberData).toEqual(expect.arrayContaining(item.memberData.filter((state) => state !== 'none' || theirs.memberData.includes('none'))));
      expect(theirs.forms).toContain('aggregate');
    }
  });

  it('agree on the states of values a node can hold', () => {
    const theirs = shape(generated('masked-values')).values;
    const ours = shape(valueProjection('k')).values;
    expect(theirs).toEqual(expect.arrayContaining(['masked']));
    expect(ours).toEqual(expect.arrayContaining(theirs));
  });
});
