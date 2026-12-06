import { parseAnalysisResult } from '@neburyx-kit/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS } from './limits.ts';
import { RunStopped, createMeter } from './meter.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge } from './testing/projections.ts';
import { createLoopSample } from './testing/sample-algorithms.ts';
import { createSyncSample } from './testing/sync-sample.ts';
import type { WorkerRun } from './worker-runner.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const handed = vi.hoisted(() => ({ runs: [] as WorkerRun[] }));

vi.mock('./worker-runner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./worker-runner.ts')>();
  return {
    ...original,
    createWorkerRunner: () => ({
      run: (request: WorkerRun) => {
        handed.runs.push(request);
        return Promise.resolve({ status: 'stopped', code: 'deadline' });
      },
    }),
  };
});

const projection = buildProjection({ nodes: ['a', 'b'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b')], incompleteLinks: [{ intermediary: elementRef('t'), reasons: ['leg-missing'] }] });
const preRunSkips = [{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }];

const scriptedClock = (atEntry: number, later: () => number): (() => number) => {
  let readings = 0;
  return () => (readings++ === 0 ? atEntry : later());
};

beforeEach(() => {
  handed.runs.length = 0;
});

describe('the deadline of a synchronous run', () => {
  const runnerWith = (clock: () => number) => createAnalysisRunner({ registry: createAlgorithmRegistry([createSyncSample('whereAmI')]), clock });
  const request = { algorithm: 'sample_sync', version: '1.0.0', projection, limits: { deadlineMs: 120 } };

  it('is refused with deadline and starts no worker when preparation used the whole deadline', async () => {
    const result = await runnerWith(scriptedClock(1_000, () => 1_120)).run(request);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual(preRunSkips);
    expect(result.settings).toMatchObject({ limits: { deadlineMs: 120 } });
    expect(parseAnalysisResult(result).ok).toBe(true);
    expect(handed.runs).toEqual([]);
  });

  it('is refused with deadline and starts no worker when less than a whole millisecond is left after preparation', async () => {
    const result = await runnerWith(scriptedClock(0, () => 119.5)).run(request);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(handed.runs).toEqual([]);
  });

  it('hands the worker what preparation left of the deadline, in whole milliseconds', async () => {
    await runnerWith(scriptedClock(1_000, () => 1_044.5)).run(request);
    expect(handed.runs.map((run) => run.timeoutMs)).toEqual([75]);
  });

  it('hands the worker the whole deadline when preparation took no time', async () => {
    await runnerWith(() => 0).run(request);
    expect(handed.runs.map((run) => run.timeoutMs)).toEqual([120]);
  });
});

describe('the deadline of a cooperative run', () => {
  const request = { algorithm: 'sample_loop', version: '1.0.0', settings: { batches: 50 }, projection, limits: { deadlineMs: 120 } };

  it('is refused with deadline and never calls the algorithm when preparation used the whole deadline', async () => {
    const loop = createLoopSample();
    const run = vi.fn(loop.run);
    const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...loop, run }]), clock: scriptedClock(0, () => 150) });
    const result = await runner.run(request);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.skipped).toEqual(preRunSkips);
    expect(run).not.toHaveBeenCalled();
  });

  it('stops at the deadline counted from the start of preparation', async () => {
    let now = 100;
    const done: number[] = [];
    const loop = createLoopSample({ onBatch: (index) => { done.push(index); now += 15; } });
    const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([loop]), clock: scriptedClock(0, () => now) });
    const result = await runner.run(request);
    expect(done).toEqual([0, 1]);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
  });

  it('counts its deadline from the start of the run it is given, not from when the meter is made', () => {
    let now = 100;
    const meter = createMeter({ limits: { ...DEFAULT_LIMITS, deadlineMs: 120 }, clock: () => now, startedAt: 0 });
    expect(() => meter.assertRunning()).not.toThrow();
    now = 120;
    expect(() => meter.assertRunning()).toThrow(RunStopped);
  });
});
