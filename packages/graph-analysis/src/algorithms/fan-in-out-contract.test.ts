import { COUNT_SCOPES, type ProjectionEdge } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from '../runner.ts';
import { contractProjections, buildProjection, elementRef, node, runAlgorithmContract, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from '../testing/index.ts';
import { fanInOut } from './fan-in-out.ts';
import { fanInOutWindowed } from './fan-in-out-windowed.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const WINDOW = { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-12-31T23:59:59Z' };
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOut, fanInOutWindowed]) });
const request = (algorithm: string, projection: ReturnType<typeof buildProjection>, settings: object, extra: object = {}) => ({ algorithm, version: '1.0.0', settings, projection, ...extra });
const settingsFor = (name: string, extra: object = {}) => ({ minLinks: 1, ...extra, ...(name === 'fan_in_out_windowed' ? WINDOW : {}) });
const nodesOf = (...ids: string[]) => ids.map((id) => node(id));
const stored = (stableId: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });

describe('the contract suite', () => {
  it('passes for fan_in_out', () => runAlgorithmContract({ algorithm: fanInOut, settings: { minLinks: 1 } }));
  it('passes for fan_in_out_windowed', () => runAlgorithmContract({ algorithm: fanInOutWindowed, settings: { minLinks: 1, ...WINDOW }, readsTime: true, needsMemberData: true }));
});

describe('the two algorithms on the contract projections', () => {
  it('gives the windowed algorithm two missing-time skips, one member-data-unavailable skip, a partial completion and no findings on the untimed projection', async () => {
    const result = await runner.run(request('fan_in_out_windowed', contractProjections.untimed(), { minLinks: 1, ...WINDOW }));
    expect(result.skipped.filter((skip) => skip.code === 'missing-time')).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }]);
    expect(result.skipped.filter((skip) => skip.code === 'member-data-unavailable')).toEqual([{ code: 'member-data-unavailable', count: { quality: 'exact', value: 1, scope: 'input' } }]);
    expect(result.completion.status).toBe('partial');
    expect(result.findings).toEqual([]);
  });

  it('cites the stored members positively on a timed fixture', async () => {
    const listed: ProjectionEdge = {
      ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: elementRef('a'), to: elementRef('t') },
      from: elementRef('a'),
      to: elementRef('t'),
      direction: 'directed',
      memberCount: { quality: 'exact', value: 2, scope: COUNT_SCOPES.members },
      memberData: 'complete',
      members: ['m1', 'm2'].map((id) => ({ ref: stored(id), observedAt: '2026-06-01T00:00:00Z' })),
    };
    const result = await runner.run(request('fan_in_out_windowed', buildProjection({ nodes: nodesOf('a', 't'), edges: [listed] }), { minLinks: 2, direction: 'in', ...WINDOW }));
    expect(result.findings[0]?.evidence).toEqual([stored('m1'), stored('m2')]);
  });

  it('gives the unwindowed algorithm the label of a folded edge on the aggregate projections', async () => {
    const result = await runner.run(request('fan_in_out', contractProjections.aggregateNone(), { minLinks: 1, direction: 'in' }));
    expect(result.findings.map((finding) => finding.counts.find((entry) => entry.name === 'links')?.count)).toContainEqual({ quality: 'lowerBound', value: 4, scope: 'members' });
  });
});

const hubs = (perHub: number, hubCount: number) => {
  const edges: ProjectionEdge[] = [];
  const ids = ['s'];
  for (let hub = 0; hub < hubCount; hub += 1) {
    ids.push(`h${hub}`);
    for (let index = 0; index < perHub; index += 1) edges.push(storedEdge(`e-${hub}-${index}`, 's', `h${hub}`, { observedAt: '2026-06-01T00:00:00Z' }));
  }
  return buildProjection({ nodes: nodesOf(...ids), edges });
};

describe('limits, stops and cancellation', () => {
  it.each(['fan_in_out', 'fan_in_out_windowed'])('refuses %s with limit-elements and with limit-edges, and no findings', async (name) => {
    const settings = settingsFor(name);
    const projection = hubs(3, 3);
    const elements = await runner.run(request(name, projection, settings, { limits: { maxElements: 2 } }));
    expect(elements.completion).toEqual({ status: 'refused', code: 'limit-elements' });
    const edges = await runner.run(request(name, projection, settings, { limits: { maxEdges: 2 } }));
    expect(edges.completion).toEqual({ status: 'refused', code: 'limit-edges' });
    expect([...elements.findings, ...edges.findings]).toEqual([]);
  });

  it.each(['fan_in_out', 'fan_in_out_windowed'])('refuses %s with limit-steps and no findings when the first pass is stopped', async (name) => {
    const result = await runner.run(request(name, hubs(3, 3), settingsFor(name, { direction: 'in' }), { limits: { maxSteps: 4 } }));
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(result.findings).toEqual([]);
  });

  it.each(['fan_in_out', 'fan_in_out_windowed'])('is partial with %s when the second pass is stopped, keeping the finished nodes, and gives the same bytes twice', async (name) => {
    const stopped = () => runner.run(request(name, hubs(3, 3), settingsFor(name, { direction: 'in' }), { limits: { maxSteps: 13 } }));
    const first = await stopped();
    expect(first.completion).toMatchObject({ status: 'partial' });
    expect(JSON.stringify(first.completion)).toContain('limit-steps');
    expect(first.findings).toHaveLength(1);
    expect(first.findings[0]?.counts.find((entry) => entry.name === 'links')?.count).toEqual({ quality: 'exact', value: 3, scope: 'members' });
    expect(first.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: 2, scope: 'input' } }] });
    expect(serializeAnalysisResult(await stopped())).toBe(serializeAnalysisResult(first));
  });

  it.each(['fan_in_out', 'fan_in_out_windowed'])('refuses %s with cancelled and with deadline, holding no findings, including during the finalization of a node with many links', async (name) => {
    const heavy = hubs(3_000, 1);
    const settings = settingsFor(name, { direction: 'in' });
    const controller = new AbortController();
    const cancelled = await runner.run(request(name, heavy, settings, { signal: controller.signal, onProgress: ({ steps }: { steps: number }) => { if (steps > 3_000) controller.abort(); } }));
    expect(cancelled.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(cancelled.findings).toEqual([]);
    let now = 0;
    const timed = createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOut, fanInOutWindowed]), clock: () => now });
    const late = await timed.run(request(name, heavy, settings, { limits: { deadlineMs: 100 }, onProgress: ({ steps }: { steps: number }) => { if (steps > 3_000) now += 1_000; } }));
    expect(late.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(late.findings).toEqual([]);
  });
});
