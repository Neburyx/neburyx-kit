import { performance } from 'node:perf_hooks';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';
import { startRequests } from './testing/host-requests.ts';
import { createLoopSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const RUN_FOR_MS = 500;

describe('a cooperative algorithm beside other requests', () => {
  it('lets other requests run while it runs for over 500 ms, and answers after them', async () => {
    const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([createLoopSample()]), limits: { defaults: { deadlineMs: 20_000 } } });
    const projection = buildProjection({ nodes: [node('a'), node('b')], edges: [storedEdge('e1', 'a', 'b')] });
    const requests = startRequests();
    const started = performance.now();
    const result = await runner.run({ algorithm: 'sample_loop', version: '1.0.0', settings: { batches: 300, workMs: 2 }, projection });
    const elapsed = performance.now() - started;
    const { handled } = requests.stop();
    expect(result.completion).toEqual({ status: 'complete' });
    expect(elapsed).toBeGreaterThan(RUN_FOR_MS);
    // A run that held the thread for over 500 ms would let at most one handler run; a count is steady under load where a lateness bound is not.
    expect(handled).toBeGreaterThan(3);
  });
});
