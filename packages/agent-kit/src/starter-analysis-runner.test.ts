import { AnalysisRegistrationError, AnalysisRequestError, CENTRALITY_ALGORITHMS, DEFAULT_LIMITS as LIBRARY_DEFAULT_LIMITS, fanInOutWindowed, findCycles, louvainCommunities, rapidMovement, sharedIdentifiers } from '@neburyx-kit/graph-analysis';
import * as library from '@neburyx-kit/graph-analysis';
import { buildProjection, node, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { communityCases, defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import type { Projection } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createFindCyclesTool, createFlowSummaryTool, createRankAndGroupTool, createSharedIdentifiersTool, createStarterAnalysisRunner, DEFAULT_LIMITS, DEFAULT_MAX_WORKERS, LIMIT_CEILINGS, type ToolImplementation } from './index.ts';
import { findCyclesContractCases, flowSummaryContractCases, rankAndGroupContractCases, sharedIdentifiersContractCases, toolContractFailures } from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const ring = buildProjection({ nodes: ['a', 'b', 'c'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a')] });
const cliques = (() => {
  const found = generate(1, communityCases).cases.find((entry) => entry.name === 'community-cliques');
  if (found === undefined) throw new Error('the generator has no community-cliques case');
  return found.projection;
})();
const identifiersFound: Projection = (() => {
  const found = generate(42, defaultCases).cases.find((fixture) => fixture.name === 'shared-identifiers');
  if (found === undefined) throw new Error('the generator has no shared-identifiers case');
  return found.projection;
})();
const sent = (id: string, from: string, to: string, time: string, value: string) => storedEdge(id, from, to, { observedAt: `2026-01-01T${time}Z`, amount: { value, unit: 'XU' } });
const flows = buildProjection({
  nodes: ['a', 'b', 'c', 'gather'].map((id) => node(id)),
  edges: [sent('in-a', 'a', 'gather', '10:00:00', '5'), sent('in-b', 'b', 'gather', '10:00:10', '5'), sent('in-c', 'c', 'gather', '10:00:20', '5')],
});

const wanted = [findCycles, ...CENTRALITY_ALGORITHMS, louvainCommunities, fanInOutWindowed, rapidMovement, sharedIdentifiers];
const isAlgorithm = (value: unknown): value is { kind: string; name: string; version: string } => typeof value === 'object' && value !== null && 'kind' in value && 'name' in value && 'version' in value;
const allAlgorithms = Object.values(library).filter(isAlgorithm);
const outcome = async (promise: Promise<unknown>): Promise<string> => promise.then(() => 'ran', (error: unknown) => (error instanceof AnalysisRequestError ? error.code : 'other'));
const resultOf = (tool: ToolImplementation, args: Record<string, unknown> = {}) => tool.run(tool.schema.parse(args), control());

describe('the starter analysis runner', () => {
  it('refuses a limit above its ceiling when it is built, and an algorithm it was not built for when it is asked', async () => {
    expect(() => createStarterAnalysisRunner({ limits: { defaults: { deadlineMs: LIMIT_CEILINGS.deadlineMs + 1 } } })).toThrow(AnalysisRegistrationError);
    const runner = createStarterAnalysisRunner();
    expect(await outcome(runner.run({ algorithm: 'not-registered', version: '1.0.0', settings: {}, projection: ring }))).toBe('unknown-algorithm');
    expect(await outcome(runner.run({ algorithm: findCycles.name, version: '9.9.9', settings: { maxLength: 3 }, projection: ring }))).toBe('unknown-algorithm');
  });

  it('registers exactly the algorithms the four tools run: every one of them, and no other the library exports', async () => {
    expect(allAlgorithms.length).toBeGreaterThan(wanted.length);
    const runner = createStarterAnalysisRunner();
    for (const algorithm of allAlgorithms) {
      const asked = await outcome(runner.run({ algorithm: algorithm.name, version: algorithm.version, settings: { notASetting: true }, projection: ring }));
      if (wanted.some((one) => one.name === algorithm.name && one.version === algorithm.version)) expect(asked, algorithm.name).not.toBe('unknown-algorithm');
      else expect(asked, algorithm.name).toBe('unknown-algorithm');
    }
  });

  it('serves all four tools over their contract cases and a known answer each', async () => {
    const runner = createStarterAnalysisRunner();
    const cycles = createFindCyclesTool({ runner, projection: () => ring });
    const ranked = createRankAndGroupTool({ runner, projection: () => cliques });
    const flow = createFlowSummaryTool({ runner, projection: () => flows });
    const shared = createSharedIdentifiersTool({ runner, project: () => Promise.resolve({ ok: true, projection: identifiersFound }), roles: { actorRole: 'actor', identifierRole: 'identifier', valueKey: 'value' } });
    expect(await toolContractFailures(cycles, findCyclesContractCases)).toEqual([]);
    expect(await toolContractFailures(ranked, rankAndGroupContractCases)).toEqual([]);
    expect(await toolContractFailures(flow, flowSummaryContractCases)).toEqual([]);
    expect(await toolContractFailures(shared, sharedIdentifiersContractCases)).toEqual([]);
    expect(await resultOf(cycles, { maxLength: 3 })).toMatchObject({ status: 'ok' });
    expect(await resultOf(ranked)).toMatchObject({ status: 'ok' });
    const flowAnswer = await resultOf(flow, { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-02T00:00:00Z', minLinks: 3, maxDelaySeconds: 60 });
    expect(flowAnswer).toMatchObject({ status: 'ok' });
    expect(JSON.stringify(flowAnswer)).toContain('gather');
    expect(await resultOf(shared)).toMatchObject({ status: 'ok' });
  });

  it('stops the worker of a synchronous algorithm at the deadline and on abort, and frees its slot', async () => {
    const short = createStarterAnalysisRunner({ limits: { defaults: { deadlineMs: 1 } }, maxWorkers: 1 });
    const late = await resultOf(createRankAndGroupTool({ runner: short, projection: () => cliques }));
    expect(late.status).not.toBe('ok');
    if (late.status === 'refused') expect(late.code).toBe('deadline');
    if (late.status === 'partial') expect(late.omitted.map((entry) => entry.code).join()).toContain('deadline');

    const one = createStarterAnalysisRunner({ maxWorkers: 1 });
    const controller = new AbortController();
    const running = resultOf(createRankAndGroupTool({ runner: one, projection: () => cliques, signal: controller.signal }));
    controller.abort();
    const aborted = await running;
    expect(aborted.status).not.toBe('ok');
    if (aborted.status === 'refused') expect(aborted.code).toBe('cancelled');
    if (aborted.status === 'partial') expect(aborted.omitted.map((entry) => entry.code).join()).toContain('cancelled');
    expect(await resultOf(createRankAndGroupTool({ runner: one, projection: () => cliques }))).toMatchObject({ status: 'ok' });
  });

  it('re-exports the library figures a host configures with', () => {
    expect(DEFAULT_LIMITS).toBe(LIBRARY_DEFAULT_LIMITS);
    expect(DEFAULT_LIMITS.deadlineMs).toBeLessThanOrEqual(LIMIT_CEILINGS.deadlineMs);
    expect(DEFAULT_MAX_WORKERS).toBeGreaterThanOrEqual(1);
  });
});
