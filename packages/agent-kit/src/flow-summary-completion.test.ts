import type { AnalysisResult, Projection, ToolResult } from '@neburyx-kit/contracts';
import { createAlgorithmRegistry, createAnalysisRunner, fanInOutWindowed, rapidMovement, type AnalysisRequest, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, node, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { describe, expect, it, vi } from 'vitest';
import { createFlowSummaryTool, type FlowSummaryToolOptions, type ToolImplementation } from './index.ts';
import { flowSummaryBehaviourFailures } from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const window = { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-02T00:00:00Z' };
const request = { ...window, minLinks: 3, maxDelaySeconds: 60 };
const sent = (id: string, from: string, to: string, time: string, value: string) => storedEdge(id, from, to, { observedAt: `2026-01-01T${time}Z`, amount: { value, unit: 'XU' } });
const flows: Projection = buildProjection({
  nodes: ['a', 'b', 'c', 'gather', 'p1', 'pass', 'p2'].map((id) => node(id)),
  edges: [sent('in-a', 'a', 'gather', '10:00:00', '5'), sent('in-b', 'b', 'gather', '10:00:10', '5'), sent('in-c', 'c', 'gather', '10:00:20', '5'), sent('pass-in', 'p1', 'pass', '12:00:00', '100'), sent('pass-out', 'pass', 'p2', '12:00:30', '100')],
});

type Change = (name: string, result: AnalysisResult) => AnalysisResult;
const FAN = 'fan_in_out_windowed';
const MOVEMENT = 'rapid_movement';
const real = (limits?: { defaults: Record<string, number> }): AnalysisRunner => createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOutWindowed, rapidMovement]), ...(limits === undefined ? {} : { limits }) });

const withoutDeadline = (given: AnalysisRequest): AnalysisRequest => {
  if (typeof given.limits !== 'object' || given.limits === null || !('deadlineMs' in given.limits)) return given;
  const { deadlineMs: _deadline, ...rest } = given.limits;
  return { ...given, limits: rest };
};

/**
 * The real runner, with the result of each algorithm changed on its way out, and a record of the requests it got. With `unbounded` the record keeps the deadline the tool asked for, but the real run is
 * given none: the runner times a run by the system clock, and a run that was given the tool's few remaining milliseconds could be cut off by the load of the machine the test runs on.
 */
function stubbed(change: Change, before: (name: string) => void = () => undefined, inner = real(), unbounded = false) {
  const requests: AnalysisRequest[] = [];
  const runner: AnalysisRunner = { run: async (given) => { requests.push(given); before(given.algorithm); return change(given.algorithm, await inner.run(unbounded ? withoutDeadline(given) : given)); } };
  return { runner, requests, names: () => requests.map((one) => one.algorithm) };
}
const only = (target: string, change: (result: AnalysisResult) => AnalysisResult): Change => (name, result) => (name === target ? change(result) : result);
const partialWith = (notDone: { code: string; count?: { quality: 'exact' | 'lowerBound' | 'unknown'; value?: number; scope: string } }[]) => (result: AnalysisResult): AnalysisResult => ({ ...result, completion: { status: 'partial', notDone: notDone as never } });
const refusedWith = (code: AnalysisResult['completion'] extends infer C ? (C extends { code: infer K } ? K : never) : never) => (result: AnalysisResult): AnalysisResult => ({ ...result, findings: [], completion: { status: 'refused', code } });

const resultOf = (options: FlowSummaryToolOptions, args: Record<string, unknown> = request): Promise<ToolResult> => {
  const tool = createFlowSummaryTool(options);
  return tool.run(tool.schema.parse(args), control());
};
const omittedOf = (result: ToolResult) => (result.status === 'partial' ? result.omitted : []);
const stableIds = (result: ToolResult, field: string): string[] => {
  if (result.status !== 'ok' && result.status !== 'partial') return [];
  const entries = result.output[field];
  return Array.isArray(entries) ? entries.map((one: { node: { stableId: string } }) => one.node.stableId) : [];
};
const lowerBound = (value: number) => ({ quality: 'lowerBound' as const, value, scope: 'input' });
const skip = { code: 'missing-time', count: { quality: 'exact' as const, value: 4, scope: 'input' } } as const;

describe('a partial flow summary', () => {
  it('is partial with the fan signals, the rapid movement findings, their citations, the input coverage and the omitted entry with its count label when only the rapid movement run is cut short', async () => {
    const stub = stubbed(only(MOVEMENT, partialWith([{ code: 'limit-steps', count: lowerBound(3) }])));
    const result = await resultOf({ runner: stub.runner, projection: () => flows });
    expect(result.status).toBe('partial');
    if (result.status !== 'partial') return;
    expect(result.omitted).toEqual([{ code: 'rapid-movement-limit-steps', count: lowerBound(3) }]);
    expect(stableIds(result, 'fanIn')).toEqual(['gather']);
    expect(stableIds(result, 'rapidMovement')).toEqual(['pass']);
    expect(result.citations.filter((citation) => citation.kind === 'element')).toHaveLength(5);
    expect(result.coverage).toMatchObject({ scope: 'input', retrieved: { quality: 'exact', value: 5, scope: 'input' } });
  });

  it('still starts the rapid movement run when the fan run is partial, and names its omitted entry fan-<code> with its count label', async () => {
    const stub = stubbed(only(FAN, partialWith([{ code: 'member-data-unavailable', count: { quality: 'exact', value: 2, scope: 'input' } }])));
    const result = await resultOf({ runner: stub.runner, projection: () => flows });
    expect(stub.names()).toEqual([FAN, MOVEMENT]);
    expect(omittedOf(result)).toEqual([{ code: 'fan-member-data-unavailable', count: { quality: 'exact', value: 2, scope: 'input' } }]);
    expect(stableIds(result, 'rapidMovement')).toEqual(['pass']);
  });

  it('holds both entries, apart, in the order fan then rapid movement, when both runs are partial, and an entry with no count has none', async () => {
    const stub = stubbed((name, result) => (name === FAN ? partialWith([{ code: 'limit-steps', count: lowerBound(1) }])(result) : partialWith([{ code: 'limit-steps' }, { code: 'member-data-unavailable', count: { quality: 'exact', value: 1, scope: 'input' } }])(result)));
    const result = await resultOf({ runner: stub.runner, projection: () => flows });
    expect(omittedOf(result)).toEqual([
      { code: 'fan-limit-steps', count: lowerBound(1) },
      { code: 'rapid-movement-limit-steps' },
      { code: 'rapid-movement-member-data-unavailable', count: { quality: 'exact', value: 1, scope: 'input' } },
    ]);
  });

  it('carries the skipped entries of each run as the runner gave them', async () => {
    const stub = stubbed((name, result) => ({ ...result, skipped: [{ ...skip, count: { ...skip.count, value: name === FAN ? 4 : 9 } }] }));
    const result = await resultOf({ runner: stub.runner, projection: () => flows });
    expect(result.status === 'ok' && result.output['skipped']).toEqual({
      fan: [{ code: 'missing-time', count: { quality: 'exact', value: 4, scope: 'input' } }],
      rapidMovement: [{ code: 'missing-time', count: { quality: 'exact', value: 9, scope: 'input' } }],
    });
  });

  it('is partial with rapid-movement-<code> and the refused run\'s own skipped entries when the rapid movement run is refused for a limit', async () => {
    const stub = stubbed(only(MOVEMENT, (result) => ({ ...refusedWith('limit-steps')(result), skipped: [skip] })));
    const result = await resultOf({ runner: stub.runner, projection: () => flows });
    expect(result.status).toBe('partial');
    expect(omittedOf(result)).toEqual([{ code: 'rapid-movement-limit-steps' }]);
    expect(result.status === 'partial' && result.output['skipped']).toMatchObject({ rapidMovement: [skip] });
    expect(stableIds(result, 'rapidMovement')).toEqual([]);
    expect(stableIds(result, 'fanIn')).toEqual(['gather']);
  });
});

describe('the deadline of a flow summary', () => {
  const clockRun = (advance: number, overrides: Partial<FlowSummaryToolOptions> = {}, change: Change = (_, result) => result) => {
    let now = 100;
    const stub = stubbed(change, (name) => { if (name === FAN) now += advance; }, real(), true);
    return { stub, result: resultOf({ runner: stub.runner, projection: () => flows, clock: () => now, ...overrides }) };
  };
  const deadlineOf = (request: AnalysisRequest | undefined): unknown => (typeof request?.limits === 'object' && request.limits !== null && 'deadlineMs' in request.limits ? request.limits.deadlineMs : undefined);

  it('does not start the rapid movement run when the deadline passed after the fan run: partial with the fan signals, rapid-movement-deadline, and no skipped list for the run that did not start', async () => {
    const { stub, result } = clockRun(6_000);
    const done = await result;
    expect(stub.names()).toEqual([FAN]);
    expect(omittedOf(done)).toEqual([{ code: 'rapid-movement-deadline' }]);
    expect(stableIds(done, 'fanIn')).toEqual(['gather']);
    expect(done.status === 'partial' && Object.keys(done.output['skipped'] as object)).toEqual(['fan']);
  });

  it('does not start it either when exactly the whole deadline has gone, and starts it with one millisecond when one is left', async () => {
    expect(omittedOf(await clockRun(5_000).result)).toEqual([{ code: 'rapid-movement-deadline' }]);
    const left = clockRun(4_999);
    expect((await left.result).status).toBe('ok');
    expect(deadlineOf(left.stub.requests[1])).toBe(1);
  });

  it('gives the rapid movement run the floor of what is left as a whole number of milliseconds, measured from just before the fan run', async () => {
    const { stub, result } = clockRun(1_234.5);
    expect((await result).status).toBe('ok');
    expect(deadlineOf(stub.requests[0])).toBeUndefined();
    expect(deadlineOf(stub.requests[1])).toBe(3_765);
  });

  it('takes the deadline from the fan result, so a lower deadline of the runner is the tool\'s', async () => {
    let now = 0;
    const stub = stubbed((_, result) => result, (name) => { if (name === FAN) now += 700.25; }, real({ defaults: { deadlineMs: 1_000 } }), true);
    const result = await resultOf({ runner: stub.runner, projection: () => flows, clock: () => now });
    expect(result.status).toBe('ok');
    expect(deadlineOf(stub.requests[1])).toBe(299);
  });

  it('does not count the time the projection function takes', async () => {
    let now = 0;
    const stub = stubbed((_, result) => result);
    const result = await resultOf({ runner: stub.runner, projection: () => { now += 9_000; return flows; }, clock: () => now });
    expect(result.status).toBe('ok');
    expect(deadlineOf(stub.requests[1])).toBe(5_000);
  });
});

describe('a refused fan run', () => {
  it.each(['limit-edges', 'limit-elements', 'limit-steps', 'deadline', 'member-data-unavailable'] as const)('refuses the tool with %s and never starts the rapid movement run', async (code) => {
    const stub = stubbed(only(FAN, refusedWith(code)));
    const result = await resultOf({ runner: stub.runner, projection: () => flows });
    expect(result).toEqual({ status: 'refused', code });
    expect(stub.names()).toEqual([FAN]);
  });

  it('refuses with the runner\'s own limit-edges when the projection has more edges than the runner allows', async () => {
    const stub = stubbed((_, result) => result, () => undefined, real({ defaults: { maxEdges: 2 } }));
    expect(await resultOf({ runner: stub.runner, projection: () => flows })).toEqual({ status: 'refused', code: 'limit-edges' });
    expect(stub.names()).toEqual([FAN]);
  });
});

describe('a cancelled flow summary', () => {
  it('is refused with cancelled, calls neither the projection nor the runner, when the signal was aborted before the tool started', async () => {
    const controller = new AbortController();
    controller.abort();
    const stub = stubbed((_, result) => result);
    const projection = vi.fn(() => flows);
    expect(await resultOf({ runner: stub.runner, projection, signal: controller.signal })).toEqual({ status: 'refused', code: 'cancelled' });
    expect(projection).not.toHaveBeenCalled();
    expect(stub.names()).toEqual([]);
  });

  it('is refused with cancelled, with no finding and no second run, when the signal is aborted while the fan run goes', async () => {
    const controller = new AbortController();
    const stub = stubbed((_, result) => result);
    const result = await resultOf({ runner: stub.runner, projection: () => { controller.abort(); return flows; }, signal: controller.signal });
    expect(result).toEqual({ status: 'refused', code: 'cancelled' });
    expect(stub.names()).toEqual([FAN]);
  });

  it('is refused with cancelled and starts no second run when the signal is aborted between the two runs', async () => {
    const controller = new AbortController();
    const stub = stubbed((_, result) => result, (name) => { if (name === FAN) queueMicrotask(() => undefined); });
    const result = await resultOf({ runner: { run: async (given) => { const done = await stub.runner.run(given); controller.abort(); return done; } }, projection: () => flows, signal: controller.signal });
    expect(result).toEqual({ status: 'refused', code: 'cancelled' });
    expect(stub.names()).toEqual([FAN]);
  });

  it('is refused with cancelled and holds no finding when the signal is aborted while the rapid movement run goes', async () => {
    const controller = new AbortController();
    const stub = stubbed((_, result) => result, (name) => { if (name === MOVEMENT) controller.abort(); });
    const result = await resultOf({ runner: stub.runner, projection: () => flows, signal: controller.signal });
    expect(result).toEqual({ status: 'refused', code: 'cancelled' });
    expect(stub.names()).toEqual([FAN, MOVEMENT]);
  });
});

describe('flowSummaryBehaviourFailures', () => {
  const tool = (options: FlowSummaryToolOptions): ToolImplementation => createFlowSummaryTool(options);
  const codes = async (toolFor: (options: FlowSummaryToolOptions) => ToolImplementation) => (await flowSummaryBehaviourFailures({ toolFor })).map((failure) => `${failure.code}: ${failure.name}`);
  const wrapping = (change: (options: FlowSummaryToolOptions, inner: ToolImplementation) => ToolImplementation) => (options: FlowSummaryToolOptions) => change(options, tool(options));

  it('lists nothing for the tool', async () => {
    expect(await flowSummaryBehaviourFailures({ toolFor: tool })).toEqual([]);
  });

  it('reports a replacement that drops the coverage citation, one that loses a signal, one that ignores the reversed window, one that runs on after a refusal, one that ignores the signal and one that ignores the clock, each by name', async () => {
    const noCoverage = wrapping((_, inner) => ({ ...inner, run: async (args, given) => { const result = await inner.run(args, given); return result.status === 'ok' ? { ...result, citations: result.citations.filter((citation) => citation.kind !== 'coverage') } : result; } }));
    expect(await codes(noCoverage)).toContain('wrong-citations: known answer');
    const noFanOut = wrapping((_, inner) => ({ ...inner, run: async (args, given) => { const result = await inner.run(args, given); return result.status === 'ok' ? { ...result, output: { ...result.output, fanOut: [] } } : result; } }));
    expect(await codes(noFanOut)).toContain('wrong-signals: known answer');
    const noWindowCheck = (options: FlowSummaryToolOptions): ToolImplementation => {
      const inner = tool(options);
      return { ...inner, run: (args, given) => inner.run({ ...args, windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-02T00:00:00Z' }, given) };
    };
    expect(await codes(noWindowCheck)).toContain('wrong-window: reversed window');
    const ignoresSignal = (options: FlowSummaryToolOptions): ToolImplementation => tool({ runner: options.runner, projection: options.projection, ...(options.clock === undefined ? {} : { clock: options.clock }) });
    expect(await codes(ignoresSignal)).toContain('wrong-cancellation: aborted before the start');
    const ignoresClock = (options: FlowSummaryToolOptions): ToolImplementation => tool({ runner: options.runner, projection: options.projection, ...(options.signal === undefined ? {} : { signal: options.signal }) });
    expect(await codes(ignoresClock)).toContain('wrong-deadline: time left after the fan run');
  });

  it('reports a replacement that goes on after a refused fan run, and one that makes a cut-short run whole', async () => {
    const goesOn = (options: FlowSummaryToolOptions): ToolImplementation => {
      const inner = tool(options);
      return { ...inner, run: async (args, given) => { const result = await inner.run(args, given); await options.runner.run({ algorithm: MOVEMENT, version: '1.0.0', settings: { maxDelaySeconds: 1, windowStart: args['windowStart'], windowEnd: args['windowEnd'] }, projection: await options.projection() }); return result; } };
    };
    expect(await codes(goesOn)).toContain('wrong-refusal: fan run refused');
    const whole = wrapping((_, inner) => ({ ...inner, run: async (args, given) => { const result = await inner.run(args, given); return result.status === 'partial' ? { status: 'ok', output: result.output, citations: result.citations, ...(result.coverage === undefined ? {} : { coverage: result.coverage }) } : result; } }));
    expect(await codes(whole)).toContain('wrong-partial: rapid movement stopped');
  });
});
