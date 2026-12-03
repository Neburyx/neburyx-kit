import type { Projection } from '@neburyx-kit/contracts';
import { createRng } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { findCycles } from './find-cycles.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { oracle, orderedCycles, projectionOf, randomGraph } from './testing/cycle-oracle.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const registry = createAlgorithmRegistry([findCycles]);
const runner = createAnalysisRunner({ registry });
const run = (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}, from = runner) =>
  from.run({ algorithm: 'find_cycles', version: '1.0.0', settings, projection, limits });
const named = (result: Awaited<ReturnType<typeof run>>): string[] => result.findings.map((finding) => finding.evidence.map((ref) => ('stableId' in ref ? ref.stableId : '')).sort().join('|'));
const names = (ids: readonly string[]) => ids.map((id) => node(id));
const ringOf = (size: number, prefix = 'r'): Projection => {
  const ids = Array.from({ length: size }, (_, at) => `${prefix}${String(at).padStart(2, '0')}`);
  return buildProjection({ nodes: names(ids), edges: ids.map((id, at) => storedEdge(`e-${id}`, id, ids[(at + 1) % size] ?? id)) });
};
const timedDense = (size: number): Projection => {
  const base = dense(size);
  return { ...base, edges: base.edges.map((edge, at) => ({ ...edge, observedAt: `2026-01-01T${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}:00Z` })) };
};
const dense = (size: number): Projection => {
  const ids = Array.from({ length: size }, (_, at) => `d${at}`);
  return buildProjection({ nodes: names(ids), edges: ids.flatMap((from) => ids.filter((to) => to !== from).map((to) => storedEdge(`x-${from}-${to}`, from, to))) });
};

describe('the cycle limit', () => {
  const seeds = [1, 42, 4294967295, ...Array.from({ length: 10 }, (_, at) => 100 + at)];
  it.each(seeds)('completes at exactly maxCycles, and is partial one cycle short, keeping the prefix of the oracle list in the documented order (seed %i)', async (seed) => {
    const graph = randomGraph(createRng(seed));
    const expected = orderedCycles(graph, 6);
    expect([...expected].sort()).toEqual([...oracle(graph, 6)].sort());
    if (expected.length < 2) return;
    const projection = projectionOf(graph);
    const limits = { maxPathLength: 8 };
    const exact = await run(projection, { maxLength: 6 }, { ...limits, maxCycles: expected.length });
    expect(exact.completion).toEqual({ status: 'complete' });
    expect(named(exact)).toEqual(expected);
    const short = await run(projection, { maxLength: 6 }, { ...limits, maxCycles: expected.length - 1 });
    expect(short.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-cycles', count: { quality: 'lowerBound', value: 1, scope: 'input' } }] });
    expect(named(short)).toEqual(expected.slice(0, expected.length - 1));
    expect(JSON.stringify(await run(projection, { maxLength: 6 }, { ...limits, maxCycles: expected.length - 1 }))).toBe(JSON.stringify(short));
  });

  it('stops at the cap in the time mode too, with two qualifying cycles and maxCycles 1', async () => {
    const at = (time: string, id: string, from: string, to: string) => storedEdge(id, from, to, { observedAt: time });
    const projection = buildProjection({
      nodes: names(['a', 'b', 'c']),
      edges: [at('2026-01-01T00:00:00Z', 'e1', 'a', 'b'), at('2026-01-01T01:00:00Z', 'e2', 'b', 'a'), at('2026-01-01T02:00:00Z', 'e3', 'b', 'c'), at('2026-01-01T03:00:00Z', 'e4', 'c', 'b')],
    });
    const result = await run(projection, { increasingTime: true }, { maxCycles: 1 });
    expect(result.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-cycles', count: { quality: 'lowerBound', value: 1, scope: 'input' } }] });
    expect(result.findings).toHaveLength(1);
    expect((await run(projection, { increasingTime: true }, { maxCycles: 2 })).completion).toEqual({ status: 'complete' });
  });
});

describe('the step limit', () => {
  it('is partial with the work not done unknown, and never an exact count of it', async () => {
    const result = await run(dense(5), { maxLength: 4 }, { maxSteps: 10 });
    expect(result.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }] });
  });
});

describe('the length limit', () => {
  it('lists the cycles up to the limit and reports a longer requested length', async () => {
    const projection = buildProjection({ nodes: names(['a', 'b', 'c', 'd']), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'a'), storedEdge('e3', 'b', 'c'), storedEdge('e4', 'c', 'd'), storedEdge('e5', 'd', 'b')] });
    const result = await run(projection, { maxLength: 5 }, { maxPathLength: 2 });
    expect(result.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-path-length', count: { quality: 'unknown', scope: 'input' } }] });
    expect(named(result)).toEqual(['e1|e2']);
  });

  it('reports nothing for a maxLength at or below the limit, or none at all', async () => {
    const projection = ringOf(5);
    expect((await run(projection, { maxLength: 4 }, { maxPathLength: 4 })).completion).toEqual({ status: 'complete' });
    expect((await run(projection, {}, { maxPathLength: 4 })).completion).toEqual({ status: 'complete' });
    expect((await run(projection, { maxLength: 3 }, { maxPathLength: 8 })).findings).toEqual([]);
  });

  it('follows a host-raised ceiling: a ring of ten is found with no maxLength', async () => {
    const raised = createAnalysisRunner({ registry, limits: { defaults: { maxPathLength: 10 }, ceilings: { maxPathLength: 12 } } });
    const result = await run(ringOf(10), {}, {}, raised);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toHaveLength(1);
    expect((await run(ringOf(10), { maxLength: 9 }, {}, raised)).findings).toEqual([]);
  });

  it('keeps the findings so far and lists both codes when the length cut and the cycle limit both apply', async () => {
    const result = await run(dense(4), { maxLength: 6 }, { maxPathLength: 3, maxCycles: 1 });
    expect(result.completion).toEqual({
      status: 'partial',
      notDone: [
        { code: 'limit-path-length', count: { quality: 'unknown', scope: 'input' } },
        { code: 'limit-cycles', count: { quality: 'lowerBound', value: 1, scope: 'input' } },
      ],
    });
    expect(result.findings).toHaveLength(1);
  });
});

describe('cancellation, the deadline and the event loop', () => {
  const JUMP = 1_000_000;

  it.each([{}, { increasingTime: true }])('is refused as cancelled when the signal aborts after positive progress, with no findings (%j)', async (settings) => {
    const controller = new AbortController();
    let calls = 0;
    const result = await runner.run({
      algorithm: 'find_cycles',
      version: '1.0.0',
      settings,
      projection: timedDense(7),
      signal: controller.signal,
      onProgress: (progress) => {
        calls += 1;
        if (calls === 3) {
          expect(progress.steps).toBeGreaterThan(0);
          controller.abort();
        }
      },
    });
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
  });

  it.each([{}, { increasingTime: true }])('is refused as past its deadline when the clock passes it after positive progress, with no findings (%j)', async (settings) => {
    let now = 0;
    let calls = 0;
    const clocked = createAnalysisRunner({ registry, clock: () => now });
    const result = await clocked.run({
      algorithm: 'find_cycles',
      version: '1.0.0',
      settings,
      projection: timedDense(7),
      limits: { deadlineMs: 1_000 },
      onProgress: (progress) => {
        calls += 1;
        if (calls === 3) {
          expect(progress.steps).toBeGreaterThan(0);
          now += JUMP;
        }
      },
    });
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
  });

  it('yields to the event loop between batches, so a task scheduled before the run runs during it', async () => {
    let now = 0;
    let ran = false;
    const seen: boolean[] = [];
    const clocked = createAnalysisRunner({ registry, clock: () => now });
    setImmediate(() => {
      ran = true;
    });
    const result = await clocked.run({ algorithm: 'find_cycles', version: '1.0.0', projection: dense(6), limits: { deadlineMs: 30_000 }, onProgress: () => {
      seen.push(ran);
      now += 1_000;
    } });
    expect(result.completion.status).toBe('complete');
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.some((value) => value)).toBe(true);
  });
});
