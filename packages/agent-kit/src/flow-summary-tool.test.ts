import { checkToolResult, parseToolDescriptor, parseToolResult, type Projection, type ToolResult } from '@neburyx-kit/contracts';
import { createAlgorithmRegistry, createAnalysisRunner, fanInOutWindowed, rapidMovement, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, node, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FLOW_SUMMARY_COVERAGE_KEY, createFlowSummaryTool, createToolSet, flowSummaryDescriptor, type ToolImplementation } from './index.ts';
import { flowSummaryContractCases, toolContractFailures } from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const window = { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-02T00:00:00Z' };
const request = { ...window, minLinks: 3, maxDelaySeconds: 60 };
const at = (time: string) => `2026-01-01T${time}Z`;
const amountOf = (value: string, unit = 'XU') => ({ value, unit });
const sent = (id: string, from: string, to: string, time: string, value: string, unit = 'XU') => storedEdge(id, from, to, { observedAt: at(time), amount: amountOf(value, unit) });
const nodesOf = (ids: readonly string[]) => ids.map((id) => node(id));

const runnerOf = (algorithms = [fanInOutWindowed, rapidMovement]): AnalysisRunner => createAnalysisRunner({ registry: createAlgorithmRegistry(algorithms) });
const spied = (runner: AnalysisRunner) => {
  const run = vi.fn(runner.run);
  return { runner: { run } as AnalysisRunner, run };
};

const resultOf = async (tool: ToolImplementation, args: Record<string, unknown> = request): Promise<ToolResult> => tool.run(tool.schema.parse(args), control());
const outputOf = (result: ToolResult): Record<string, unknown> => {
  if (result.status !== 'ok' && result.status !== 'partial') throw new Error(`no output: ${result.status}`);
  return result.output;
};
const stableIds = (entries: unknown): string[] => (Array.isArray(entries) ? entries.map((one: { node: { stableId: string } }) => one.node.stableId).sort() : []);

/** Three nodes that gather, one that spreads, one that passes value on, and three links just outside the window. */
const flows: Projection = buildProjection({
  nodes: nodesOf(['a', 'b', 'c', 'gather', 'spread', 'x', 'y', 'z', 'pass', 'p1', 'p2', 'late', 'q1', 'q2', 'q3']),
  edges: [
    sent('in-a', 'a', 'gather', '10:00:00', '5'),
    sent('in-b', 'b', 'gather', '10:00:10', '5'),
    sent('in-c', 'c', 'gather', '10:00:20', '5'),
    sent('out-x', 'spread', 'x', '11:00:00', '5'),
    sent('out-y', 'spread', 'y', '11:00:10', '5'),
    sent('out-z', 'spread', 'z', '11:00:20', '5'),
    sent('pass-in', 'p1', 'pass', '12:00:00', '100'),
    sent('pass-out', 'pass', 'p2', '12:00:30', '100'),
    storedEdge('late-1', 'q1', 'late', { observedAt: '2025-12-30T10:00:00Z', amount: amountOf('5') }),
    storedEdge('late-2', 'q2', 'late', { observedAt: '2025-12-30T10:00:10Z', amount: amountOf('5') }),
    storedEdge('late-3', 'q3', 'late', { observedAt: '2025-12-30T10:00:20Z', amount: amountOf('5') }),
  ],
});

describe('the flow_summary tool', () => {
  it('returns the contract ok result through the tool set: the fan-in, fan-out and pass-through nodes of the window, a citation per link once and a coverage citation', async () => {
    const { runner, run } = spied(runnerOf());
    const projection = vi.fn(() => flows);
    const set = createToolSet();
    expect(set.addStarter(createFlowSummaryTool({ runner, projection })).ok).toBe(true);
    expect(set.offers().map((offer) => offer.name)).toEqual(['flow_summary']);
    const text = await set.dispatch({ callId: 'c1', name: 'flow_summary', args: request }, control());
    const parsed = parseToolResult(JSON.parse(text));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.value.status !== 'ok') throw new Error('not ok');
    const descriptor = parseToolDescriptor(flowSummaryDescriptor);
    expect(descriptor.ok && checkToolResult(descriptor.value, parsed.value)).toEqual([]);
    const output = parsed.value.output;
    expect(stableIds(output['fanIn'])).toEqual(['gather']);
    expect(stableIds(output['fanOut'])).toEqual(['spread']);
    expect(stableIds(output['rapidMovement'])).toEqual(['pass']);
    expect(output['fanIn']).toEqual([
      {
        node: { sourceId: 'analysis-source', entityType: 'node-kind', stableId: 'gather' },
        direction: 'in',
        status: 'fan',
        counterparts: ['a', 'b', 'c'].map((stableId) => ({ sourceId: 'analysis-source', entityType: 'node-kind', stableId })),
        counts: [{ name: 'links', count: { quality: 'exact', value: 3, scope: 'members' } }, { name: 'counterparts', count: { quality: 'exact', value: 3, scope: 'input' } }],
      },
    ]);
    expect(output['rapidMovement']).toEqual([
      {
        node: { sourceId: 'analysis-source', entityType: 'node-kind', stableId: 'pass' },
        unit: 'XU',
        moved: { value: '100', unit: 'XU' },
        counts: [{ name: 'inLinks', count: { quality: 'exact', value: 1, scope: 'members' } }, { name: 'outLinks', count: { quality: 'exact', value: 1, scope: 'members' } }],
      },
    ]);
    expect(output['skipped']).toEqual({ fan: [], rapidMovement: [] });
    const cited = parsed.value.citations.filter((citation) => citation.kind === 'element').map((citation) => citation.ref).map((ref) => ('form' in ref && ref.form === 'stored' ? ref.stableId : ''));
    expect([...cited].sort()).toEqual(['in-a', 'in-b', 'in-c', 'out-x', 'out-y', 'out-z', 'pass-in', 'pass-out']);
    expect(parsed.value.citations.filter((citation) => citation.kind === 'coverage')).toEqual([{ kind: 'coverage', key: FLOW_SUMMARY_COVERAGE_KEY }]);
    expect(parsed.value.coverage).toEqual({ scope: 'input', retrieved: { quality: 'exact', value: 11, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 });
    expect(projection).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(2);
    const [fanCall, movementCall] = run.mock.calls.map(([call]) => call);
    expect(fanCall).toMatchObject({ algorithm: 'fan_in_out_windowed', settings: { minLinks: 3, direction: 'both', ...window }, projection: flows });
    expect(movementCall).toMatchObject({ algorithm: 'rapid_movement', settings: { maxDelaySeconds: 60, ...window }, projection: flows });
  });

  it('holds no node whose links are outside the window, and no node at all when the projection has none', async () => {
    const result = await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => flows }));
    const output = outputOf(result);
    const all = [...stableIds(output['fanIn']), ...stableIds(output['fanOut']), ...stableIds(output['rapidMovement'])];
    expect(all).not.toContain('late');
    const empty = outputOf(await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => buildProjection({ nodes: nodesOf(['a']) }) })));
    expect(empty).toEqual({ fanIn: [], fanOut: [], rapidMovement: [], skipped: { fan: [], rapidMovement: [] } });
    expect((await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => buildProjection({ nodes: nodesOf(['a']) }) }))).status).toBe('ok');
  });

  describe('units', () => {
    const mixed: Projection = buildProjection({
      nodes: nodesOf(['p1', 'p2', 'q1', 'q2', 'pass', 'small']),
      edges: [
        sent('first-unit-in', 'p1', 'pass', '12:00:00', '100'),
        sent('first-unit-out', 'pass', 'p2', '12:00:10', '100'),
        sent('eur-in', 'p1', 'pass', '12:00:00', '7', 'YU'),
        sent('eur-out', 'pass', 'p2', '12:00:10', '7', 'YU'),
        sent('small-in', 'q1', 'small', '12:00:00', '30'),
        sent('small-out', 'small', 'q2', '12:00:10', '30'),
      ],
    });

    it('gives one entry per node and unit and never adds across units', async () => {
      const output = outputOf(await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => mixed })));
      const moved = (output['rapidMovement'] as { node: { stableId: string }; unit: string; moved: { value: string } }[]).map((one) => `${one.node.stableId}/${one.unit}/${one.moved.value}`).sort();
      expect(moved).toEqual(['pass/XU/100', 'pass/YU/7', 'small/XU/30']);
    });

    it('filters only the unit of the least amount', async () => {
      const output = outputOf(await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => mixed }), { ...request, minAmount: amountOf('50') }));
      const moved = (output['rapidMovement'] as { node: { stableId: string }; unit: string }[]).map((one) => `${one.node.stableId}/${one.unit}`).sort();
      expect(moved).toEqual(['pass/XU', 'pass/YU']);
    });
  });

  describe('the window', () => {
    it('fails with invalid-settings, and calls neither the projection nor the runner, when the window is reversed', async () => {
      const { runner, run } = spied(runnerOf());
      const projection = vi.fn(() => flows);
      const result = await resultOf(createFlowSummaryTool({ runner, projection }), { ...request, windowStart: window.windowEnd, windowEnd: window.windowStart });
      expect(result).toEqual({ status: 'failed', code: 'invalid-settings' });
      expect(projection).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    });

    it('accepts a window that is a single instant', async () => {
      const instant = '2026-01-01T10:00:00Z';
      const result = await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => flows }), { ...request, windowStart: instant, windowEnd: instant, minLinks: 1 });
      expect(result.status).toBe('ok');
    });

    it('fails with invalid-settings from the fan algorithm for a day that does not exist, with the projection called once', async () => {
      const { runner, run } = spied(runnerOf());
      const projection = vi.fn(() => flows);
      const result = await resultOf(createFlowSummaryTool({ runner, projection }), { ...request, windowStart: '2026-02-30T00:00:00Z', windowEnd: '2026-03-01T00:00:00Z' });
      expect(result).toEqual({ status: 'failed', code: 'invalid-settings' });
      expect(projection).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledTimes(1);
    });
  });

  describe('links with no amount or no time', () => {
    const uneven: Projection = buildProjection({
      nodes: nodesOf(['a', 'b', 'c', 'd', 'mid', 'out']),
      edges: [
        sent('in-1', 'a', 'mid', '12:00:00', '10'),
        storedEdge('in-2', 'b', 'mid', { observedAt: at('12:00:10') }),
        sent('out-1', 'mid', 'out', '12:00:20', '10'),
        storedEdge('no-time', 'c', 'd', { amount: amountOf('3') }),
        storedEdge('no-time-no-amount', 'c', 'd'),
      ],
    });

    it('counts a link with no amount in the fan signals only, and reports the skips of each run apart', async () => {
      const output = outputOf(await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => uneven }), { ...request, minLinks: 2 }));
      expect(output['fanIn']).toMatchObject([{ node: { stableId: 'mid' }, counts: [{ name: 'links', count: { quality: 'exact', value: 2, scope: 'members' } }, expect.anything()] }]);
      expect(output['rapidMovement']).toMatchObject([{ node: { stableId: 'mid' }, counts: [{ name: 'inLinks', count: { value: 1 } }, { name: 'outLinks', count: { value: 1 } }] }]);
      expect(output['skipped']).toEqual({
        fan: [{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }],
        rapidMovement: [{ code: 'missing-time', count: { quality: 'exact', value: 1, scope: 'input' } }],
      });
    });
  });

  describe('an abort of the signal', () => {
    const afterRun = (inner: AnalysisRunner, controller: AbortController, abortOnRun: 1 | 2): AnalysisRunner => {
      let calls = 0;
      return { run: (req) => { calls += 1; const mine = calls; return inner.run(req).then((result) => { if (mine === abortOnRun) controller.abort(); return result; }); } };
    };

    it('returns the finished result unchanged when the signal aborts just as the rapid movement run resolves', async () => {
      const baseline = await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => flows }));
      expect(baseline.status).toBe('ok');
      const controller = new AbortController();
      const result = await resultOf(createFlowSummaryTool({ runner: afterRun(runnerOf(), controller, 2), projection: () => flows, signal: controller.signal }));
      expect(result).toEqual(baseline);
      expect(controller.signal.aborted).toBe(true);
    });

    it('is refused with cancelled, and returns no finding, when the signal aborts as the fan run resolves and the deadline for the second run is also spent', async () => {
      const ticks = [0, 1e9];
      const clock = (): number => ticks.shift() ?? 1e9;
      const controller = new AbortController();
      const { runner, run } = spied(runnerOf());
      const result = await resultOf(createFlowSummaryTool({ runner: afterRun(runner, controller, 1), projection: () => flows, signal: controller.signal, clock }));
      expect(result).toEqual({ status: 'refused', code: 'cancelled' });
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('stops the rapid movement run, and is refused with cancelled, when the signal aborts between the two runs', async () => {
      const controller = new AbortController();
      const { runner, run } = spied(runnerOf());
      const result = await resultOf(createFlowSummaryTool({ runner: afterRun(runner, controller, 1), projection: () => flows, signal: controller.signal }));
      expect(result).toEqual({ status: 'refused', code: 'cancelled' });
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('is refused with cancelled when the signal aborts before the fan run finishes', async () => {
      const controller = new AbortController();
      const inner = runnerOf();
      const runner: AnalysisRunner = { run: (req) => { controller.abort(); return inner.run(req); } };
      expect(await resultOf(createFlowSummaryTool({ runner, projection: () => flows, signal: controller.signal }))).toEqual({ status: 'refused', code: 'cancelled' });
    });
  });

  describe('the runner', () => {
    it('fails with unknown-algorithm when the rapid movement algorithm is not registered, and when the fan algorithm is not', async () => {
      expect(await resultOf(createFlowSummaryTool({ runner: runnerOf([fanInOutWindowed]), projection: () => flows }))).toEqual({ status: 'failed', code: 'unknown-algorithm' });
      expect(await resultOf(createFlowSummaryTool({ runner: runnerOf([rapidMovement]), projection: () => flows }))).toEqual({ status: 'failed', code: 'unknown-algorithm' });
    });

    it('fails with invalid-projection when the projection breaks the contract, and throws any other error', async () => {
      const broken = { ...flows, nodes: 'none' };
      const result = await resultOf(createFlowSummaryTool({ runner: runnerOf(), projection: () => Object.assign({}, broken) as never }));
      expect(result).toEqual({ status: 'failed', code: 'invalid-projection' });
      const failing = createFlowSummaryTool({ runner: runnerOf(), projection: () => Promise.reject(new Error('gate down')) });
      await expect(resultOf(failing)).rejects.toThrow('gate down');
    });
  });

  it('takes an open start, which reaches the links before any start, or an open end, sending neither algorithm a bound it was not given', async () => {
    const run = vi.fn(runnerOf().run);
    const runner: AnalysisRunner = { run };
    const open = await resultOf(createFlowSummaryTool({ runner, projection: () => flows }), { minLinks: 3, maxDelaySeconds: 60, windowEnd: window.windowEnd });
    expect(stableIds(outputOf(open)['fanIn'])).toEqual(['gather', 'late']);
    for (const [call] of run.mock.calls) {
      expect(call.settings).not.toHaveProperty('windowStart');
      expect(call.settings).toHaveProperty('windowEnd', window.windowEnd);
    }
    run.mockClear();
    await resultOf(createFlowSummaryTool({ runner, projection: () => flows }), { minLinks: 3, maxDelaySeconds: 60, windowStart: window.windowStart });
    for (const [call] of run.mock.calls) expect(call.settings).not.toHaveProperty('windowEnd');
  });

  it('fails in the tool set with invalid-arguments with neither end of the window, before anything runs', async () => {
    const run = vi.fn(runnerOf().run);
    const set = createToolSet();
    expect(set.addStarter(createFlowSummaryTool({ runner: { run }, projection: () => flows })).ok).toBe(true);
    const parsed = parseToolResult(JSON.parse(await set.dispatch({ callId: 'c1', name: 'flow_summary', args: { minLinks: 3, maxDelaySeconds: 60 } }, control())));
    expect(parsed.ok && parsed.value).toMatchObject({ status: 'failed', code: 'invalid-arguments' });
    expect(run).not.toHaveBeenCalled();
  });

  describe('the contract', () => {
    const tool = () => createFlowSummaryTool({ runner: runnerOf(), projection: () => flows });
    const replaced = (change: Readonly<Record<string, unknown>>, schema: z.ZodObject<z.ZodRawShape>): ToolImplementation => ({ ...tool(), descriptor: { ...flowSummaryDescriptor, ...change }, schema });

    it('lists nothing for the tool, and nothing for a compatible replacement', async () => {
      expect(await toolContractFailures(tool(), flowSummaryContractCases)).toEqual([]);
      expect(await toolContractFailures({ ...tool(), descriptor: { ...flowSummaryDescriptor, version: '1.2.0' } }, flowSummaryContractCases)).toEqual([]);
    });

    it('reports a replacement that changes the input schema, and one that changes the output schema, each as a descriptor change', async () => {
      const properties = { ...(flowSummaryDescriptor.inputSchema.properties as Record<string, unknown>), extra: { type: 'boolean' } };
      const input = replaced({ inputSchema: { ...flowSummaryDescriptor.inputSchema, properties } }, tool().schema.extend({ extra: z.boolean().optional() }));
      expect((await toolContractFailures(input, flowSummaryContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
      const output = replaced({ outputSchema: { ...(flowSummaryDescriptor.outputSchema as Record<string, unknown>), required: ['fanIn'] } }, tool().schema);
      expect((await toolContractFailures(output, flowSummaryContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
    });

    it('pins the descriptor of version 1.1.0 apart from the tool, so a change to the tool\'s own descriptor shows', () => {
      expect(flowSummaryContractCases.descriptor).toEqual(flowSummaryDescriptor);
    });

    it('has no field for a projection, a query or a limit', () => {
      const names = Object.keys(flowSummaryDescriptor.inputSchema.properties);
      expect(names.sort()).toEqual(['linkRole', 'maxDelaySeconds', 'minAmount', 'minLinks', 'windowEnd', 'windowStart']);
    });
  });
});
