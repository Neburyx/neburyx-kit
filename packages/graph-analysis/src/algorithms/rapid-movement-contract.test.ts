import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from '../runner.ts';
import { buildProjection, contractProjections, node, runAlgorithmContract, storedEdge } from '../testing/index.ts';
import { rapidMovement } from './rapid-movement.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const WINDOW = { windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-12-31T23:59:59Z' };
const SETTINGS = { maxDelaySeconds: 60, ...WINDOW };
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([rapidMovement]) });
const run = (projection: ReturnType<typeof buildProjection>, extra: object = {}) => runner.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: SETTINGS, projection, ...extra });
const move = (id: string, from: string, to: string, second: number, value = '1', extra: object = {}): ProjectionEdge => storedEdge(id, from, to, { observedAt: `2026-06-01T10:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}Z`, amount: { value, unit: 'XU' }, ...extra });
const nodesOf = (...ids: string[]) => ids.map((id) => node(id));

describe('the contract suite', () => {
  it('passes for rapid_movement', () => runAlgorithmContract({ algorithm: rapidMovement, settings: SETTINGS, needsMemberData: true }));
});

describe('rapid_movement on the contract projections', () => {
  it('counts the edges with an amount and no time as missing-time, and no edge without an amount', async () => {
    const edges = [storedEdge('u1', 'a', 'b', { amount: { value: '1', unit: 'XU' } }), storedEdge('u2', 'b', 'c', { amount: { value: '1', unit: 'XU' } }), storedEdge('u3', 'c', 'd')];
    const result = await run(buildProjection({ nodes: nodesOf('a', 'b', 'c', 'd'), edges }));
    expect(result.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }]);
    expect(result.findings).toEqual([]);
  });

  it('finds nothing on the untimed projection, whose edges hold no amount, and gives the skip and completion of an algorithm that needs member data', async () => {
    const result = await run(contractProjections.untimed());
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'member-data-unavailable', count: { quality: 'exact', value: 1, scope: 'input' } }]);
    expect(result.completion.status).toBe('partial');
  });
});

const hubs = (hubCount: number) => {
  const edges: ProjectionEdge[] = [];
  const ids: string[] = [];
  for (let hub = 0; hub < hubCount; hub += 1) {
    ids.push(`a-src${hub}`, `h${hub}`, `z-dst${hub}`);
    edges.push(move(`i${hub}`, `a-src${hub}`, `h${hub}`, 0), move(`o${hub}`, `h${hub}`, `z-dst${hub}`, 5));
  }
  return buildProjection({ nodes: nodesOf(...ids), edges });
};

describe('limits, stops and cancellation', () => {
  it('refuses with limit-elements and with limit-edges, and no findings', async () => {
    const elements = await run(hubs(3), { limits: { maxElements: 2 } });
    expect(elements.completion).toEqual({ status: 'refused', code: 'limit-elements' });
    const edges = await run(hubs(3), { limits: { maxEdges: 2 } });
    expect(edges.completion).toEqual({ status: 'refused', code: 'limit-edges' });
    expect([...elements.findings, ...edges.findings]).toEqual([]);
  });

  it('refuses with limit-steps and no findings when the first pass is stopped', async () => {
    const result = await run(hubs(3), { limits: { maxSteps: 4 } });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(result.findings).toEqual([]);
  });

  it('is partial when the second pass is stopped, keeping the finished nodes, and gives the same bytes twice', async () => {
    const stopped = () => run(hubs(3), { limits: { maxSteps: 6 + 2 + 1 } });
    const first = await stopped();
    expect(first.completion).toMatchObject({ status: 'partial' });
    expect(JSON.stringify(first.completion)).toContain('limit-steps');
    expect(first.completion).toMatchObject({ notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: 2, scope: 'input' } }] });
    expect(first.findings).toHaveLength(1);
    expect(first.findings[0]?.payload['moved']).toEqual({ value: '1', unit: 'XU' });
    expect(serializeAnalysisResult(await stopped())).toBe(serializeAnalysisResult(first));
  });

  const heavy = {
    'very many inflows and one outflow': () => buildProjection({ nodes: nodesOf('s', 'h', 'd'), edges: [...Array.from({ length: 3_000 }, (_, index) => move(`i${index}`, 's', 'h', 0)), move('o', 'h', 'd', 5)] }),
    'very many outflows and one inflow': () => buildProjection({ nodes: nodesOf('s', 'h', 'd'), edges: [move('i', 's', 'h', 0), ...Array.from({ length: 3_000 }, (_, index) => move(`o${index}`, 'h', 'd', 5))] }),
  };
  it.each(Object.entries(heavy))('refuses with cancelled and with deadline, holding no findings, while a node with %s is being matched', async (_name, build) => {
    const projection = build();
    const controller = new AbortController();
    const cancelled = await run(projection, { signal: controller.signal, onProgress: ({ steps }: { steps: number }) => { if (steps > 3_001) controller.abort(); } });
    expect(cancelled.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(cancelled.findings).toEqual([]);
    let now = 0;
    const timed = createAnalysisRunner({ registry: createAlgorithmRegistry([rapidMovement]), clock: () => now });
    const late = await timed.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: SETTINGS, projection, limits: { deadlineMs: 100 }, onProgress: ({ steps }: { steps: number }) => { if (steps > 3_001) now += 1_000; } });
    expect(late.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(late.findings).toEqual([]);
  });
});
