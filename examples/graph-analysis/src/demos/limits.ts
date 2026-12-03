import type { AnalysisResult } from '@neburyx-kit/contracts';
import type { AnalysisRequest, AnalysisRunner } from '@neburyx-kit/graph-analysis';
import type { FixtureCase } from '@neburyx-kit/graph-fixtures';
import { generate } from '@neburyx-kit/graph-fixtures';
import { projectionOf } from '../built.ts';
import type { Check, Demo, Outcome } from '../outcome.ts';
import { listOf, stableIds } from '../refs.ts';
import { CYCLE_EDGES, CYCLE_NODES } from './cycles.ts';
import { SHARED_SETTINGS } from './shared-identifiers.ts';

/** What was not done is never an exact count: a stop gives a lower bound or no number. */
function noExactCountLeft(result: AnalysisResult): boolean {
  const { completion } = result;
  if (completion.status !== 'partial') return true;
  return completion.notDone.every((entry) => entry.count !== undefined && (entry.count.quality === 'lowerBound' || entry.count.quality === 'unknown'));
}

const NO_EXACT_COUNT = 'no count of the work left is exact';

function notDoneCount(result: AnalysisResult): { quality: string; value?: number } | undefined {
  const { completion } = result;
  const count = completion.status === 'partial' ? completion.notDone[0]?.count : undefined;
  return count === undefined ? undefined : { quality: count.quality, ...(count.quality === 'lowerBound' ? { value: count.value } : {}) };
}

const stoppedWith = (result: AnalysisResult, code: string): boolean => result.completion.status === 'partial' && result.completion.notDone.some((entry) => entry.code === code);
const refusedWith = (result: AnalysisResult, code: string): boolean => result.completion.status === 'refused' && result.completion.code === code;
const findingIds = (result: AnalysisResult, key: string): string[][] => result.findings.map((finding) => stableIds(listOf(finding.payload, key)));

async function cyclesStoppedByCount(runner: AnalysisRunner): Promise<Outcome> {
  const request: AnalysisRequest = { algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 3 }, projection: projectionOf(CYCLE_NODES, CYCLE_EDGES), limits: { maxCycles: 1 } };
  const result = await runner.run(request);
  const count = notDoneCount(result);
  const checks: Check[] = [
    { label: 'the run is partial with limit-cycles', ok: stoppedWith(result, 'limit-cycles') },
    { label: 'the count of what was not done is a lowerBound of 1', ok: count?.quality === 'lowerBound' && count.value === 1 },
    { label: 'the one finding is the first cycle', ok: JSON.stringify(findingIds(result, 'edges')) === JSON.stringify([['c1', 'c2', 'c3']]) },
    { label: NO_EXACT_COUNT, ok: noExactCountLeft(result) },
  ];
  const known = ['partial: limit-cycles with a lowerBound 1 count (at least one more cycle was not listed)', 'the one finding is the first cycle: c1, c2, c3', 'the list is not complete'];
  return { title: 'Cycles, stopped after one cycle', request, result, known, checks };
}

const sharedRequest = (fixture: FixtureCase, maxSteps: number): AnalysisRequest => ({ algorithm: 'shared_identifiers', version: '1.0.0', settings: SHARED_SETTINGS, projection: fixture.projection, limits: { maxSteps } });

async function sharedStoppedAfterOneGroup(runner: AnalysisRunner, fixture: FixtureCase, work: { edges: number; identifiers: number }): Promise<Outcome> {
  const request = sharedRequest(fixture, work.edges + work.identifiers + 2);
  const result = await runner.run(request);
  const first = [...(fixture.expected.sharedByNode?.[0]?.identifier ?? [])];
  const checks: Check[] = [
    { label: 'the run is partial with limit-steps', ok: stoppedWith(result, 'limit-steps') },
    { label: 'the count of what was not done is unknown', ok: notDoneCount(result)?.quality === 'unknown' },
    { label: 'the one finding is the first node group', ok: JSON.stringify(findingIds(result, 'identifiers')) === JSON.stringify([first]) },
    { label: NO_EXACT_COUNT, ok: noExactCountLeft(result) },
  ];
  const known = ['steps: one per edge, one per identifier node read for its value, then one per identifier node examined and one per group', `partial: limit-steps with an unknown count, holding the first node group (identifier ${first.join(', ')})`];
  return { title: `Shared identifiers, stopped after one group (maxSteps ${work.edges} edges + ${work.identifiers} identifier nodes + 2)`, request, result, known, checks };
}

async function sharedStoppedBeforeAnyGroup(runner: AnalysisRunner, fixture: FixtureCase, work: { edges: number; identifiers: number }): Promise<Outcome> {
  const request = sharedRequest(fixture, work.edges + work.identifiers + 1);
  const result = await runner.run(request);
  const checks: Check[] = [
    { label: 'the run is refused with limit-steps', ok: refusedWith(result, 'limit-steps') },
    { label: 'there is no finding', ok: result.findings.length === 0 },
    { label: NO_EXACT_COUNT, ok: noExactCountLeft(result) },
  ];
  const known = ['refused: limit-steps, with no finding (half a group is not a result)'];
  return { title: `Shared identifiers, stopped before any group (maxSteps ${work.edges} edges + ${work.identifiers} identifier nodes + 1)`, request, result, known, checks };
}

async function cyclesRefusedForSize(runner: AnalysisRunner): Promise<Outcome> {
  const request: AnalysisRequest = { algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 3 }, projection: projectionOf(CYCLE_NODES, CYCLE_EDGES), limits: { maxElements: CYCLE_NODES.length - 1 } };
  const result = await runner.run(request);
  const checks: Check[] = [
    { label: 'the run is refused with limit-elements', ok: refusedWith(result, 'limit-elements') },
    { label: 'there is no finding', ok: result.findings.length === 0 },
    { label: NO_EXACT_COUNT, ok: noExactCountLeft(result) },
  ];
  return { title: `Cycles on a projection with ${CYCLE_NODES.length} nodes, maxElements ${CYCLE_NODES.length - 1}`, request, result, known: ['refused: limit-elements, before the algorithm starts, with no finding'], checks };
}

export const limitsDemo: Demo = {
  name: 'limits',
  run: async (runner, seed) => {
    const fixture = generate(seed).cases.find((entry) => entry.name === 'shared-identifiers');
    if (fixture === undefined) throw new Error('the generator has no shared-identifiers case');
    const work = { edges: fixture.projection.edges.length, identifiers: fixture.projection.nodes.filter((node) => node.role === 'identifier').length };
    const outcomes = [await cyclesStoppedByCount(runner), await sharedStoppedAfterOneGroup(runner, fixture, work), await sharedStoppedBeforeAnyGroup(runner, fixture, work), await cyclesRefusedForSize(runner)];
    return { outcomes, notes: [] };
  },
};
