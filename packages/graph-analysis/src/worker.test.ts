import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisFaultError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult, type AnalysisRunnerOptions } from './runner.ts';
import { startRequests } from './testing/host-requests.ts';
import { buildProjection, elementRef, node, storedEdge } from './testing/projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';
import { createSyncSample } from './testing/sync-sample.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const projection = buildProjection({ nodes: ['a', 'b', 'c'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c')], incompleteLinks: [{ intermediary: elementRef('t'), reasons: ['leg-missing'] }] });
const names = ['where', 'spin', 'forever', 'steps', 'explode', 'exit', 'junk', 'values', 'degree'] as const;
const exports: Record<(typeof names)[number], string> = { where: 'whereAmI', spin: 'spinFor', forever: 'spinForever', steps: 'countSteps', explode: 'throwsInside', exit: 'exitsEarly', junk: 'answersWithJunk', values: 'readsValues', degree: 'degreeInWorker' };
const sample = (key: (typeof names)[number]) => createSyncSample(exports[key], `sample_${key}`);
const runnerOf = (options: Partial<AnalysisRunnerOptions> = {}) => createAnalysisRunner({ registry: createAlgorithmRegistry([...names.map(sample)]), ...options });
const request = (key: (typeof names)[number] | 'degree', settings: object = {}, extra: object = {}) => ({ algorithm: `sample_${key}`, version: '1.0.0', settings, projection, ...extra });

describe('a synchronous algorithm', () => {
  it('runs in a worker thread on the first run and on every run, never on the main thread', async () => {
    const runner = runnerOf();
    for (let run = 0; run < 2; run += 1) {
      const result = await runner.run(request('where'));
      expect(result.findings[0]?.payload).toMatchObject({ inWorker: true });
      expect(result.findings[0]?.payload['threadId']).toBeGreaterThan(0);
    }
  });

  it('gives the bytes a cooperative run of the same algorithm gives', async () => {
    const asCooperative = { ...degreeSample, name: 'sample_degree' };
    const inPlace = await createAnalysisRunner({ registry: createAlgorithmRegistry([asCooperative]) }).run(request('degree', { minDegree: 1 }));
    const inWorker = await runnerOf().run(request('degree', { minDegree: 1 }));
    expect(serializeAnalysisResult(inWorker).replace(/sample_degree/g, 'x')).toBe(serializeAnalysisResult(inPlace).replace(/sample_degree/g, 'x'));
  });

  it('counts the skips it reads inside the worker', async () => {
    const withMasked = buildProjection({ nodes: [node('a', [{ key: 'k', state: 'masked' }])] });
    const result = await runnerOf().run({ ...request('values'), projection: withMasked });
    expect(result.skipped).toEqual([{ code: 'masked-value', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('stops at the steps limit inside the worker, labelling what was not done as a lower bound, or refuses when nothing is worth returning', async () => {
    const partial = await runnerOf().run(request('steps', { batches: 8 }, { limits: { maxSteps: 3 } }));
    expect(partial.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: 5, scope: 'input' } }] });
    const refused = await runnerOf().run(request('steps', { batches: 8, usable: false }, { limits: { maxSteps: 3 } }));
    expect(refused.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(refused.findings).toEqual([]);
  });
});

describe('stopping a worker', () => {
  it('terminates a worker that never answers when the deadline expires, refuses with the pre-run skips only and frees the slot', async () => {
    const runner = runnerOf({ maxWorkers: 1 });
    const result = await runner.run(request('forever', {}, { limits: { deadlineMs: 2_000 } }));
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
    expect((await runner.run(request('where'))).completion).toEqual({ status: 'complete' });
  });

  it('terminates a worker that has started when the signal aborts, and never starts one for a signal already aborted', async () => {
    const runner = runnerOf({ maxWorkers: 1 });
    const controller = new AbortController();
    const result = await runner.run(request('forever', {}, { signal: controller.signal, onProgress: () => controller.abort() }));
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    const aborted = new AbortController();
    aborted.abort();
    let started = 0;
    const never = await runner.run(request('forever', {}, { signal: aborted.signal, onProgress: () => (started += 1) }));
    expect(never.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(started).toBe(0);
    expect((await runner.run(request('where'))).completion).toEqual({ status: 'complete' });
  });

  it('queues runs past maxWorkers, counts the wait against the deadline and does not start a run cancelled while waiting', async () => {
    const runner = runnerOf({ maxWorkers: 1 });
    const first = runner.run(request('spin', { ms: 400 }, { limits: { deadlineMs: 20_000 } }));
    let startedWaiting = 0;
    const late = runner.run(request('where', {}, { limits: { deadlineMs: 100 }, onProgress: () => (startedWaiting += 1) }));
    const controller = new AbortController();
    const cancelled = runner.run(request('where', {}, { signal: controller.signal, onProgress: () => (startedWaiting += 1) }));
    setTimeout(() => controller.abort(), 20);
    expect((await late).completion).toEqual({ status: 'refused', code: 'deadline' });
    expect((await cancelled).completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(startedWaiting).toBe(0);
    expect((await first).completion).toEqual({ status: 'complete' });
  });
});

describe('a worker that fails', () => {
  it.each(['explode', 'exit', 'junk'] as const)('is a fault with no result when the algorithm %s', async (key) => {
    const runner = runnerOf();
    const attempt = runner.run(request(key));
    await expect(attempt).rejects.toThrow(AnalysisFaultError);
    await expect(attempt).rejects.toThrow(/worker-failed/);
    expect((await runner.run(request('where'))).completion).toEqual({ status: 'complete' });
  });
});

describe('a synchronous algorithm beside other requests', () => {
  it('lets other requests run while a worker holds its thread for over 500 ms', async () => {
    const runner = runnerOf({ maxWorkers: 1 });
    const requests = startRequests();
    const started = performance.now();
    const result = await runner.run(request('spin', { ms: 600 }, { limits: { deadlineMs: 20_000 } }));
    const elapsed = performance.now() - started;
    const { handled } = requests.stop();
    expect(result.completion).toEqual({ status: 'complete' });
    expect(elapsed).toBeGreaterThan(500);
    // A run that held the thread for over 500 ms would let at most one handler run; a count is steady under load where a lateness bound is not.
    expect(handled).toBeGreaterThan(3);
  });
});

describe('the kit rule on exempt files', () => {
  it('names both worker scripts', () => {
    const rule = readFileSync(fileURLToPath(new URL('../../../CLAUDE.md', import.meta.url)), 'utf8');
    expect(rule).toContain('packages/grounded-answers/src/check-worker.ts');
    expect(rule).toContain('packages/graph-analysis/src/analysis-worker.ts');
  });
});
