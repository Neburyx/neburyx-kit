import { catalogueFailures } from '@neburyx-kit/agent-kit';
import { findCyclesContractCases, flowSummaryContractCases, rankAndGroupContractCases, searchEntitiesContractCases, sharedIdentifiersContractCases, toolContractFailures } from '@neburyx-kit/agent-kit/testing';
import { describe, expect, it, vi } from 'vitest';
import { initialize, request, send } from './client.ts';
import { SEARCHABLE, buildProjection } from './fixture.ts';
import { createHost, type HostOptions } from './host.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const FLOW = { windowStart: '2031-05-01T10:00:00Z', windowEnd: '2031-05-01T10:10:00Z', minLinks: 2, maxDelaySeconds: 120, linkRole: 'transfer' };
const CYCLES = { maxLength: 4, increasingTime: false };
const RANK = { measure: 'degree', top: 5 };

const ARGUMENTS: Readonly<Record<string, unknown>> = { shared_identifiers: {}, find_cycles: CYCLES, flow_summary: FLOW, rank_and_group: RANK };
const NAMES = ['search_entities', 'shared_identifiers', 'find_cycles', 'flow_summary', 'rank_and_group'];

interface CallResult {
  readonly isError: boolean;
  readonly content: { readonly text: string }[];
  readonly structuredContent: { readonly status: string; readonly code?: string; readonly output: Record<string, unknown>; readonly omitted?: { readonly code: string }[]; readonly citations: { readonly kind: string }[] };
}

async function call(options: HostOptions, name: string, args: unknown) {
  const host = createHost(options);
  await initialize(host);
  const reply = await send(host, request(1, 'tools/call', { name, arguments: args }));
  return { host, reply, result: reply?.result as unknown as CallResult }; // the shape the server writes for a call
}

const ids = (values: unknown): string[] => (Array.isArray(values) ? values.map((value) => String((value as { stableId?: unknown }).stableId)) : []); // a reference in a result

describe('the tools offered', () => {
  it('lists the read tool and the four analysis tools, and the catalogue check finds nothing', async () => {
    const host = createHost();
    expect(host.toolSet.offers().map((offer) => offer.name)).toEqual(NAMES);
    expect(catalogueFailures(host.descriptors, { expected: NAMES })).toEqual([]);
  });
});

describe('each analysis tool on the normal runner', () => {
  it('passes the tool set result through unchanged, with the labels the library gave', async () => {
    for (const name of Object.keys(ARGUMENTS)) {
      const { result } = await call({}, name, ARGUMENTS[name]);
      const fresh = createHost();
      const direct = JSON.parse(await fresh.toolSet.dispatch({ callId: 'x', name, args: ARGUMENTS[name] as Record<string, unknown> }, control())) as unknown; // the shape of what the tool set returned, checked by the assertions that follow
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual(direct);
      expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
      expect(result.structuredContent.status).toBe('ok');
      expect(result.structuredContent.citations.length).toBeGreaterThan(0);
    }
  });

  it('finds the actors that share an identifier node and the pair that share a value, citing the edges', async () => {
    const { result } = await call({}, 'shared_identifiers', {});
    const groups = (result.structuredContent.output['groups'] as { basis: string; identifiers: unknown; actors: unknown; counts: { count: { quality: string } }[] }[]).map((group) => ({ basis: group.basis, identifiers: ids(group.identifiers), actors: ids(group.actors).sort(), exact: group.counts.every((entry) => entry.count.quality === 'exact') })); // the shape of what the server wrote, checked by the assertions that follow
    expect(groups).toEqual([
      { basis: 'node', identifiers: ['i1'], actors: ['a1', 'a2'], exact: true },
      { basis: 'value', identifiers: ['i2', 'i3'], actors: ['a3', 'a4'], exact: true },
    ]);
    expect(result.structuredContent.citations).toHaveLength(4);
  });

  it('finds the one ring of three, with its edges, and an exact count within the input', async () => {
    const { result } = await call({}, 'find_cycles', CYCLES);
    const output = result.structuredContent.output as { cycles: { length: number; nodes: unknown; edges: unknown }[]; cycleCount: unknown }; // the shape of what the server wrote, checked by the assertions that follow
    expect(output.cycles.map((cycle) => ({ length: cycle.length, nodes: ids(cycle.nodes), edges: ids(cycle.edges) }))).toEqual([{ length: 3, nodes: ['a1', 'a2', 'a3'], edges: ['t-1', 't-2', 't-3'] }]);
    expect(output.cycleCount).toEqual({ quality: 'exact', value: 1, scope: 'input' });
  });

  it('finds the fan-in at h1 and the value a2 and a3 passed on soon after it came in', async () => {
    const { result } = await call({}, 'flow_summary', FLOW);
    const output = result.structuredContent.output as { fanIn: { node: unknown; counts: { name: string; count: unknown }[] }[]; fanOut: unknown[]; rapidMovement: { node: unknown; unit: string; moved: unknown }[] }; // the shape of what the server wrote, checked by the assertions that follow
    expect(output.fanIn.map((entry) => ids([entry.node])[0])).toEqual(['h1']);
    expect(output.fanIn[0]?.counts.find((entry) => entry.name === 'links')?.count).toEqual({ quality: 'exact', value: 3, scope: 'members' });
    expect(output.fanOut).toEqual([]);
    expect(output.rapidMovement.map((entry) => ({ node: ids([entry.node])[0], unit: entry.unit, moved: entry.moved }))).toEqual([
      { node: 'a2', unit: 'XU', moved: { value: '100', unit: 'XU' } },
      { node: 'a3', unit: 'XU', moved: { value: '100', unit: 'XU' } },
    ]);
  });

  it('ranks the five best connected nodes with the two communities of five', async () => {
    const { result } = await call({}, 'rank_and_group', RANK);
    const output = result.structuredContent.output as { ranking: { node: unknown; rank: number; group: string | null }[]; groups: { size: number; members: unknown }[]; groupCount: unknown; rankedCount: unknown; nodeCount: unknown }; // the shape of what the server wrote, checked by the assertions that follow
    expect(output.ranking.map((row) => row.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(output.groups.map((group) => ids(group.members).sort())).toEqual([['a1', 'a2', 'a3', 'i1', 'i2'], ['a4', 'a5', 'a6', 'h1', 'i3']]);
    expect(output.groupCount).toEqual({ quality: 'exact', value: 2, scope: 'input' });
    expect(output.nodeCount).toEqual({ quality: 'exact', value: 10, scope: 'input' });
  });
});

describe('a run stopped by a limit', () => {
  const ONE_STEP = { runnerLimits: { defaults: { maxSteps: 1 } } } as const;

  it.each([
    ['shared_identifiers', {}, { sharedLimits: { maxSteps: 1 } }],
    ['flow_summary', FLOW, ONE_STEP],
    ['rank_and_group', RANK, ONE_STEP],
  ] as const)('refuses %s at the step limit with its code, as an error result with no finding', async (name, args, options) => {
    const { result } = await call(options, name, args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ status: 'refused', code: 'limit-steps' });
  });

  it('answers find_cycles partial at the cycle limit with a lower-bound count and the code it stopped at', async () => {
    const { result } = await call({ projection: buildProjection({ secondRing: true }), runnerLimits: { defaults: { maxCycles: 1 } } }, 'find_cycles', CYCLES);
    expect(result.isError).toBe(false);
    expect(result.structuredContent.status).toBe('partial');
    expect(result.structuredContent.omitted).toMatchObject([{ code: 'limit-cycles', count: { quality: 'lowerBound' } }]);
    expect(result.structuredContent.output['cycleCount']).toEqual({ quality: 'lowerBound', value: 1, scope: 'input' });
  });

  it('answers find_cycles partial at the step limit with a count that is not exact', async () => {
    const { result } = await call(ONE_STEP, 'find_cycles', CYCLES);
    expect(result.structuredContent.status).toBe('partial');
    expect(result.structuredContent.omitted).toMatchObject([{ code: 'limit-steps', count: { quality: 'unknown' } }]);
    expect((result.structuredContent.output['cycleCount'] as { quality: string }).quality).not.toBe('exact'); // the shape of what the server wrote, checked by the assertions that follow
  });
});

describe('arguments an analysis tool does not accept', () => {
  it.each([
    ['find_cycles', { ...CYCLES, projection: { nodes: [] } }],
    ['find_cycles', { ...CYCLES, maxSteps: 1 }],
    ['shared_identifiers', { basis: 'node', query: 'MATCH (n) RETURN n' }],
    ['flow_summary', { ...FLOW, limits: { maxSteps: 9 } }],
    ['rank_and_group', { ...RANK, projection: {} }],
  ])('refuses %s with an extra field before the projection or the runner is reached', async (name, args) => {
    const { host, result } = await call({}, name, args);
    expect(result).toMatchObject({ isError: true, structuredContent: { status: 'failed', code: 'invalid-arguments' } });
    expect(host.counts).toEqual({ projection: 0, runner: 0 });
  });
});

describe('the example as a tool provider', () => {
  it('passes the published contract cases of all five tools', async () => {
    const cases = [searchEntitiesContractCases(SEARCHABLE), sharedIdentifiersContractCases, findCyclesContractCases, flowSummaryContractCases, rankAndGroupContractCases];
    const host = createHost();
    expect(host.implementations).toHaveLength(cases.length);
    for (const [index, contract] of cases.entries()) {
      const tool = host.implementations[index];
      if (tool === undefined) throw new Error('missing tool');
      expect(await toolContractFailures(tool, contract)).toEqual([]);
    }
  });
});
