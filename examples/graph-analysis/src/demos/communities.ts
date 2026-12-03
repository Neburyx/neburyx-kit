import type { AnalysisResult } from '@neburyx-kit/contracts';
import type { AnalysisRequest, AnalysisRunner } from '@neburyx-kit/graph-analysis';
import type { FixtureCase } from '@neburyx-kit/graph-fixtures';
import { communityCases, generate } from '@neburyx-kit/graph-fixtures';
import type { Check, Demo, Outcome } from '../outcome.ts';
import { listOf, sorted, stableIds } from '../refs.ts';

/** The seed the algorithm is given; a different one may find a different partition, so the demo states it. */
const ALGORITHM_SEED = 7;
/** The library rounds modularity to 12 decimal places, so a stated figure is compared within a hair above that. */
const MODULARITY_BOUND = 1e-9;

const request = (fixture: FixtureCase, extra: Partial<AnalysisRequest> = {}): AnalysisRequest => ({
  algorithm: 'louvain_communities',
  version: '1.0.0',
  settings: { seed: ALGORITHM_SEED },
  projection: fixture.projection,
  ...extra,
});

const summaryOf = (result: AnalysisResult): Readonly<Record<string, unknown>> => result.findings[0]?.payload ?? {};
const groupsOf = (result: AnalysisResult): string[][] => result.findings.slice(1).map((finding) => sorted(stableIds(listOf(finding.payload, 'members'))));

function partitionChecks(fixture: FixtureCase, result: AnalysisResult, again: AnalysisResult): Check[] {
  const stated = fixture.expected.communities;
  const summary = summaryOf(result);
  const modularity = summary['modularity'];
  return [
    { label: 'the communities are the stated groups, largest first', ok: stated !== undefined && JSON.stringify(groupsOf(result)) === JSON.stringify(stated.groups.map(sorted)) },
    { label: 'the nodes in no community are as many as stated', ok: stated !== undefined && summary['singletons'] === stated.singletons },
    { label: `the modularity is the stated one within ${MODULARITY_BOUND}`, ok: stated !== undefined && typeof modularity === 'number' && Math.abs(modularity - stated.modularity) < MODULARITY_BOUND },
    { label: `the seed ${ALGORITHM_SEED} is echoed in the summary`, ok: summary['seed'] === ALGORITHM_SEED },
    { label: 'the same seed gives the same result twice', ok: JSON.stringify(result) === JSON.stringify(again) },
    { label: 'the run is complete', ok: result.completion.status === 'complete' },
  ];
}

async function partitionOutcome(runner: AnalysisRunner, fixture: FixtureCase, title: string, known: readonly string[]): Promise<Outcome> {
  const asked = request(fixture);
  const result = await runner.run(asked);
  const again = await runner.run(asked);
  return { title, request: asked, result, known, checks: partitionChecks(fixture, result, again) };
}

async function stoppedBySteps(runner: AnalysisRunner, fixture: FixtureCase): Promise<Outcome> {
  const work = fixture.projection.nodes.length + fixture.projection.edges.length;
  const asked = request(fixture, { limits: { maxSteps: work - 1 } });
  const result = await runner.run(asked);
  const checks: Check[] = [
    { label: 'the run is refused with limit-steps', ok: result.completion.status === 'refused' && result.completion.code === 'limit-steps' },
    { label: 'there is no finding and no count', ok: result.findings.length === 0 && result.skipped.length === 0 },
  ];
  const known = [`steps: ${fixture.projection.nodes.length} nodes + ${fixture.projection.edges.length} edges are charged to build the graph, so one step fewer stops the run`, 'refused: limit-steps, with no finding and no count (a half-run partition is not a result)'];
  return { title: `Communities, maxSteps ${work - 1} (one under the cost of building the graph)`, request: asked, result, known, checks };
}

function fixtureNamed(seed: number, name: string): FixtureCase {
  const fixture = generate(seed, communityCases).cases.find((entry) => entry.name === name);
  if (fixture === undefined) throw new Error(`the generator has no ${name} case`);
  return fixture;
}

export const communitiesDemo: Demo = {
  name: 'communities',
  run: async (runner, seed) => {
    const cliques = fixtureNamed(seed, 'community-cliques');
    const mixed = fixtureNamed(seed, 'community-mixed');
    const outcomes = [
      await partitionOutcome(runner, cliques, `Communities of two cliques joined by one edge (seed ${seed}, algorithm seed ${ALGORITHM_SEED})`, ['two communities of five: the clique p-000 to p-004 and the clique p-005 to p-009, no node outside them', 'the modularity is the stated one, from the edge counts of the graph', 'the same seed gives the same result twice']),
      await partitionOutcome(runner, mixed, `Communities with parallel, reciprocal and mixed-direction edges (seed ${seed}, algorithm seed ${ALGORITHM_SEED})`, ['direction is ignored and each counted edge between two nodes adds one, so the heavier triangle with its tied node forms one community and the other triangle a second', 'one node has no edge and stays in no community (one singleton); the self-loop is dropped']),
      await stoppedBySteps(runner, cliques),
    ];
    return { outcomes, notes: [] };
  },
};
