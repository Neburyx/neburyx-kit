import { parseAnalysisResult } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRequestError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult, type AnalysisRunnerOptions } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge } from './testing/projections.ts';
import { createLoopSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const projection = buildProjection({ nodes: ['a', 'b'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b')], incompleteLinks: [{ intermediary: elementRef('t'), reasons: ['leg-missing'] }] });
const request = (settings: object, extra: object = {}) => ({ algorithm: 'sample_loop', version: '1.0.0', settings, projection, ...extra });
const runnerOf = (hooks: Parameters<typeof createLoopSample>[0], options: Partial<AnalysisRunnerOptions> = {}) => createAnalysisRunner({ registry: createAlgorithmRegistry([createLoopSample(hooks)]), ...options });

describe('cancellation', () => {
  it('stops a run that has done work when the signal aborts, and the algorithm is not called again', async () => {
    const controller = new AbortController();
    const done: number[] = [];
    const runner = runnerOf({ onBatch: (index) => { done.push(index); if (index === 2) controller.abort(); } });
    const result = await runner.run(request({ batches: 50 }, { signal: controller.signal }));
    expect(done).toEqual([0, 1, 2]);
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
    expect(parseAnalysisResult(result).ok).toBe(true);
  });

  it('observes the progress the algorithm reports, so a test aborts after computation has started', async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const result = await runnerOf({}).run(request({ batches: 50 }, { signal: controller.signal, onProgress: ({ steps }: { steps: number }) => { seen.push(steps); if (steps >= 4) controller.abort(); } }));
    expect(seen.at(-1)).toBeGreaterThanOrEqual(4);
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
  });

  it('never calls the algorithm for a signal already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const onBatch = vi.fn();
    const result = await runnerOf({ onBatch }).run(request({ batches: 5 }, { signal: controller.signal }));
    expect(onBatch).not.toHaveBeenCalled();
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
  });
});

describe('the deadline', () => {
  it('stops a run that has done work when the injected clock passes it', async () => {
    let now = 0;
    const done: number[] = [];
    const runner = runnerOf({ onBatch: (index) => { done.push(index); now += 40; } }, { clock: () => now });
    const result = await runner.run(request({ batches: 50 }, { limits: { deadlineMs: 100 } }));
    expect(done).toEqual([0, 1, 2]);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
    expect(result.settings).toMatchObject({ limits: { deadlineMs: 100 } });
  });

  it('refuses a deadline of zero or above its ceiling as a request error', async () => {
    const runner = runnerOf({});
    for (const deadlineMs of [0, 30_001]) await expect(runner.run(request({ batches: 1 }, { limits: { deadlineMs } }))).rejects.toThrow(AnalysisRequestError);
  });
});

describe('a stop that lands during the last piece of work', () => {
  const BATCHES = 3;
  const last = BATCHES - 1;

  it('refuses as cancelled, and stops at that checkpoint, when the signal aborts inside the last progress callback', async () => {
    const controller = new AbortController();
    const done: number[] = [];
    const onProgress = ({ steps }: { steps: number }) => {
      if (steps === last) controller.abort();
    };
    const result = await runnerOf({ onBatch: (index) => done.push(index) }, { clock: () => 0 }).run(request({ batches: BATCHES }, { signal: controller.signal, onProgress }));
    expect(done).toEqual([0, 1]);
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
    expect(parseAnalysisResult(result).ok).toBe(true);
  });

  it('refuses as deadline, and stops at that checkpoint, when the clock passes it inside the last progress callback, by less than a yield slice', async () => {
    let now = 0;
    const done: number[] = [];
    const onProgress = ({ steps }: { steps: number }) => {
      if (steps === last) now += 5;
    };
    const result = await runnerOf({ onBatch: (index) => done.push(index) }, { clock: () => now }).run(request({ batches: BATCHES }, { limits: { deadlineMs: 5 }, onProgress }));
    expect(done).toEqual([0, 1]);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
  });

  it('refuses as cancelled when the signal aborts during the work after the last checkpoint', async () => {
    const controller = new AbortController();
    const result = await runnerOf({ onBatch: (index) => { if (index === last) controller.abort(); } }, { clock: () => 0 }).run(request({ batches: BATCHES }, { signal: controller.signal }));
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
  });

  it('refuses as deadline when the clock passes it during the work after the last checkpoint', async () => {
    let now = 0;
    const result = await runnerOf({ onBatch: (index) => { if (index === last) now += 1_000; } }, { clock: () => now }).run(request({ batches: BATCHES }, { limits: { deadlineMs: 100 } }));
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
  });

  it('leaves a run that finishes cleanly unchanged', async () => {
    let now = 0;
    const seen: number[] = [];
    const result = await runnerOf({}, { clock: () => now }).run(request({ batches: BATCHES }, { signal: new AbortController().signal, limits: { deadlineMs: 100 }, onProgress: ({ steps }: { steps: number }) => { seen.push(steps); now += 1; } }));
    expect(seen).toEqual([0, 1, 2]);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toHaveLength(1);
  });
});

describe('a runner after a stopped run', () => {
  it('gives the result a new runner gives, and leaves no worker or timer behind', async () => {
    const stopped = runnerOf({});
    const controller = new AbortController();
    await stopped.run(request({ batches: 50 }, { signal: controller.signal, onProgress: () => controller.abort() }));
    const before = process.getActiveResourcesInfo().length;
    const again = await stopped.run(request({ batches: 3 }));
    const fresh = await runnerOf({}).run(request({ batches: 3 }));
    expect(serializeAnalysisResult(again)).toBe(serializeAnalysisResult(fresh));
    expect(process.getActiveResourcesInfo().length).toBeLessThanOrEqual(before);
  });
});
