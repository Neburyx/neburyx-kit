import { parseToolResult, type AnalysisResult, type Projection, type ToolResult } from '@neburyx-kit/contracts';
import { createAlgorithmRegistry, createAnalysisRunner, fanInOutWindowed, rapidMovement, type AnalysisRequest, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, node, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import type { FlowSummaryToolOptions } from '../flow-summary-tool.ts';
import type { AgentControl } from '../offer.ts';
import type { ToolImplementation } from '../tool-set.ts';

/** What a fork supplies: its `flow_summary` tool built over the runner, projection function, signal and clock the suite gives it. */
export interface FlowSummaryBehaviourFixture {
  readonly toolFor: (options: FlowSummaryToolOptions) => ToolImplementation;
}

export type FlowSummaryBehaviourCode = 'wrong-result' | 'wrong-signals' | 'wrong-citations' | 'wrong-units' | 'wrong-window' | 'wrong-partial' | 'wrong-refusal' | 'wrong-cancellation' | 'wrong-deadline';

export interface FlowSummaryBehaviourFailure {
  readonly code: FlowSummaryBehaviourCode;
  /** The case that failed. */
  readonly name: string;
}

const control = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const window = { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-02T00:00:00Z' };
const request = { ...window, minLinks: 3, maxDelaySeconds: 60 };
const sent = (id: string, from: string, to: string, time: string, value: string, unit = 'XU') => storedEdge(id, from, to, { observedAt: `2026-01-01T${time}Z`, amount: { value, unit } });
const ids = ['a', 'b', 'c', 'gather', 'spread', 'x', 'y', 'z', 'pass', 'p1', 'p2'];

const projection: Projection = buildProjection({
  nodes: ids.map((id) => node(id)),
  edges: [
    sent('in-a', 'a', 'gather', '10:00:00', '5'),
    sent('in-b', 'b', 'gather', '10:00:10', '5'),
    sent('in-c', 'c', 'gather', '10:00:20', '5'),
    sent('out-x', 'spread', 'x', '11:00:00', '5'),
    sent('out-y', 'spread', 'y', '11:00:10', '5'),
    sent('out-z', 'spread', 'z', '11:00:20', '5'),
    sent('pass-in', 'p1', 'pass', '12:00:00', '100'),
    sent('pass-out', 'pass', 'p2', '12:00:30', '100'),
    sent('second-unit-in', 'p1', 'pass', '12:00:00', '7', 'YU'),
    sent('second-unit-out', 'pass', 'p2', '12:00:30', '7', 'YU'),
  ],
});

const cited = ['in-a', 'in-b', 'in-c', 'out-x', 'out-y', 'out-z', 'pass-in', 'pass-out', 'second-unit-in', 'second-unit-out'];

async function run(tool: ToolImplementation, args: Readonly<Record<string, unknown>>): Promise<ToolResult | undefined> {
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) return undefined;
  const result = parseToolResult(await tool.run(parsed.data, control()));
  return result.ok ? result.value : undefined;
}

const names = (result: ToolResult | undefined, field: string): string[] => {
  if (result === undefined || (result.status !== 'ok' && result.status !== 'partial')) return [];
  const entries = result.output[field];
  return Array.isArray(entries) ? entries.flatMap((entry) => (typeof entry === 'object' && entry !== null && 'node' in entry && typeof entry.node === 'object' && entry.node !== null && 'stableId' in entry.node ? [String(entry.node.stableId)] : [])).sort() : [];
};

const moved = (result: ToolResult | undefined): string[] => {
  if (result === undefined || result.status !== 'ok' || !Array.isArray(result.output['rapidMovement'])) return [];
  return result.output['rapidMovement'].flatMap((entry) => (typeof entry === 'object' && entry !== null && 'unit' in entry && 'moved' in entry && typeof entry.moved === 'object' && entry.moved !== null && 'value' in entry.moved ? [`${String(entry.unit)}/${String(entry.moved.value)}`] : [])).sort();
};

const stable = (result: ToolResult | undefined): string[] =>
  result === undefined || (result.status !== 'ok' && result.status !== 'partial') ? [] : result.citations.flatMap((citation) => (citation.kind === 'element' && 'stableId' in citation.ref ? [citation.ref.stableId] : [])).sort();

const real = (): AnalysisRunner => createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOutWindowed, rapidMovement]) });

/** A runner that gives the real result of each algorithm after `change` has had a look at it. */
function changing(change: (name: string, result: AnalysisResult) => AnalysisResult): { readonly runner: AnalysisRunner; readonly started: string[]; readonly requests: AnalysisRequest[] } {
  const started: string[] = [];
  const requests: AnalysisRequest[] = [];
  const inner = real();
  return { started, requests, runner: { run: async (given: AnalysisRequest) => { started.push(given.algorithm); requests.push(given); return change(given.algorithm, await inner.run(given)); } } };
}

const omittedCodes = (result: ToolResult | undefined): string[] => (result?.status === 'partial' ? result.omitted.map((entry) => entry.code) : []);

/**
 * Runs the behaviour a replacement of `flow_summary` must keep, over a synthetic projection: the known answer (the three signals, each link cited once, a coverage citation),
 * units that are never added, a reversed window, a run that is cut short, a refused fan run, and a cancellation. It returns each case that failed, none when the tool passes.
 * Run `toolContractFailures` with `flowSummaryContractCases` as well, for the descriptor and the schemas.
 */
export async function flowSummaryBehaviourFailures(fixture: FlowSummaryBehaviourFixture): Promise<FlowSummaryBehaviourFailure[]> {
  const failures: FlowSummaryBehaviourFailure[] = [];
  const fail = (code: FlowSummaryBehaviourCode, name: string): void => void failures.push({ code, name });

  const all = await run(fixture.toolFor({ runner: real(), projection: () => projection }), request);
  if (all?.status !== 'ok') fail('wrong-result', 'known answer');
  if (names(all, 'fanIn').join() !== 'gather' || names(all, 'fanOut').join() !== 'spread' || [...new Set(names(all, 'rapidMovement'))].join() !== 'pass') fail('wrong-signals', 'known answer');
  if (stable(all).join() !== cited.join() || (all?.status === 'ok' && !all.citations.some((citation) => citation.kind === 'coverage'))) fail('wrong-citations', 'known answer');
  if (moved(all).join() !== 'XU/100,YU/7') fail('wrong-units', 'two units');

  const spy = changing((_, result) => result);
  const reversed = await run(fixture.toolFor({ runner: spy.runner, projection: () => projection }), { ...request, windowStart: window.windowEnd, windowEnd: window.windowStart });
  if (reversed?.status !== 'failed' || reversed.code !== 'invalid-settings' || spy.started.length > 0) fail('wrong-window', 'reversed window');

  const cut = changing((name, result) => (name === 'rapid_movement' ? { ...result, completion: { status: 'partial', notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: 2, scope: 'input' } }] } } : result));
  const partial = await run(fixture.toolFor({ runner: cut.runner, projection: () => projection }), request);
  if (partial?.status !== 'partial' || omittedCodes(partial).join() !== 'rapid-movement-limit-steps' || names(partial, 'fanIn').join() !== 'gather') fail('wrong-partial', 'rapid movement stopped');

  const refusedFan = changing((name, result) => (name === 'fan_in_out_windowed' ? { ...result, findings: [], completion: { status: 'refused', code: 'limit-edges' } } : result));
  const refused = await run(fixture.toolFor({ runner: refusedFan.runner, projection: () => projection }), request);
  if (refused?.status !== 'refused' || refused.code !== 'limit-edges' || refusedFan.started.includes('rapid_movement')) fail('wrong-refusal', 'fan run refused');

  const controller = new AbortController();
  controller.abort();
  const cancelledSpy = changing((_, result) => result);
  const cancelled = await run(fixture.toolFor({ runner: cancelledSpy.runner, projection: () => projection, signal: controller.signal }), request);
  if (cancelled?.status !== 'refused' || cancelled.code !== 'cancelled' || cancelledSpy.started.length > 0) fail('wrong-cancellation', 'aborted before the start');

  let now = 0;
  const slow = changing((name, result) => { if (name === 'fan_in_out_windowed') now += 1_234.5; return result; });
  const late = await run(fixture.toolFor({ runner: slow.runner, projection: () => projection, clock: () => now }), request);
  const limits = slow.requests[1]?.limits;
  const deadline = typeof limits === 'object' && limits !== null && 'deadlineMs' in limits ? limits.deadlineMs : undefined;
  if (late?.status !== 'ok' || deadline !== 3_765) fail('wrong-deadline', 'time left after the fan run');

  now = 0;
  const spent = changing((name, result) => { if (name === 'fan_in_out_windowed') now += 6_000; return result; });
  const over = await run(fixture.toolFor({ runner: spent.runner, projection: () => projection, clock: () => now }), request);
  if (over?.status !== 'partial' || omittedCodes(over).join() !== 'rapid-movement-deadline' || spent.started.includes('rapid_movement') || names(over, 'fanIn').join() !== 'gather') fail('wrong-deadline', 'no time left after the fan run');
  return failures;
}
