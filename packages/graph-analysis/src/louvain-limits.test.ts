import { BroadcastChannel } from 'node:worker_threads';
import type { AnalysisResult, Projection } from '@neburyx-kit/contracts';
import { communityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION, louvainCommunities } from './index.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { startRequests } from './testing/host-requests.ts';
import { HEARTBEAT_CHANNEL } from './testing/louvain-holding-module.ts';
import { louvainHoldingAlgorithm } from './testing/louvain-holding.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const cliques = (() => {
  const found = generate(1, communityCases).cases.find((entry) => entry.name === 'community-cliques');
  if (found === undefined) throw new Error('the generator has no community-cliques case');
  return found.projection;
})();
const charge = (projection: Projection, counted = true): number => (projection.nodes.length + projection.edges.length) * (counted ? 3 : 1);

const real = createAnalysisRunner({ registry: createAlgorithmRegistry([louvainCommunities]) });
const request = (projection: Projection, extra: Record<string, unknown> = {}) => ({ algorithm: LOUVAIN_COMMUNITIES_NAME, version: LOUVAIN_COMMUNITIES_VERSION, projection, settings: {}, limits: {}, ...extra }) as never;
const withoutSettings = (result: AnalysisResult) => ({ ...result, settings: undefined });

/** Counts the heartbeats the holding worker posts. */
function listen(): { readonly count: () => number; readonly close: () => void } {
  const channel = new BroadcastChannel(HEARTBEAT_CHANNEL);
  let beats = 0;
  channel.onmessage = () => {
    beats += 1;
  };
  return { count: () => beats, close: () => channel.close() };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the holding algorithm and returns what the stop looked like from outside. */
async function holdThenStop(extra: (stop: () => void) => Record<string, unknown>) {
  const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([louvainHoldingAlgorithm()]) });
  const beats = listen();
  const requests = startRequests();
  let started = 0;
  const startedAt = performance.now();
  let stoppedAt = 0;
  const options = extra(() => {
    stoppedAt = performance.now();
  });
  const onProgress = options['onProgress'] as (() => void) | undefined;
  const result = await runner.run(request(cliques, { ...options, onProgress: () => { started += 1; onProgress?.(); } }));
  const returnedAt = performance.now();
  const handled = requests.stop().handled;
  const beatsAtReturn = beats.count();
  await wait(100);
  const during = beats.count();
  await wait(500);
  const after = beats.count() - during;
  beats.close();
  return { result, started, handled, beatsAtReturn, beatsAfter: after, elapsed: returnedAt - startedAt, sinceStop: returnedAt - stoppedAt };
}

describe('a run that cannot finish', () => {
  it('is refused with cancelled and no finding when aborted after the worker has started, returns within 1000 ms of the abort, leaves no worker and keeps the host responsive', async () => {
    const controller = new AbortController();
    const outcome = await holdThenStop((stop) => ({
      signal: controller.signal,
      onProgress: () => {
        setTimeout(() => {
          stop();
          controller.abort();
        }, 200);
      },
    }));
    expect(outcome.started).toBeGreaterThan(0);
    expect(outcome.beatsAtReturn).toBeGreaterThan(0);
    expect(outcome.result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(outcome.result.findings).toEqual([]);
    expect(outcome.sinceStop).toBeLessThan(1000);
    expect(outcome.handled).toBeGreaterThanOrEqual(1);
    expect(outcome.beatsAfter).toBe(0);
  });

  it('is refused with deadline and no finding when a real deadline of 2000 ms passes after the worker has started, leaves no worker and keeps the host responsive', async () => {
    const outcome = await holdThenStop(() => ({ limits: { deadlineMs: 2000 } }));
    expect(outcome.started).toBeGreaterThan(0);
    expect(outcome.beatsAtReturn).toBeGreaterThan(0);
    expect(outcome.result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(outcome.result.findings).toEqual([]);
    expect(outcome.elapsed).toBeLessThan(3000);
    expect(outcome.handled).toBeGreaterThanOrEqual(1);
    expect(outcome.beatsAfter).toBe(0);
  });
});

describe('the step limit', () => {
  it('refuses with limit-steps and no finding one step below the charge, and completes at exactly the charge with the findings of a generous limit', async () => {
    const needed = charge(cliques);
    const generous = await real.run(request(cliques));
    const exact = await real.run(request(cliques, { limits: { maxSteps: needed } }));
    const short = await real.run(request(cliques, { limits: { maxSteps: needed - 1 } }));
    expect(short.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(short.findings).toEqual([]);
    expect(exact.completion).toEqual({ status: 'complete' });
    expect(withoutSettings(exact)).toEqual(withoutSettings(generous));
    expect(exact.settings).toMatchObject({ limits: { maxSteps: needed } });
    expect(generous.settings).not.toMatchObject({ limits: { maxSteps: needed } });
  });

  it.each([
    ['nodes only', buildProjection({ nodes: [node('a'), node('b')] })],
    ['self-loops only', buildProjection({ nodes: [node('a')], edges: [storedEdge('l1', 'a', 'a')] })],
  ])('charges the build alone for an input of %s: exactly that completes with no finding and one step less is refused', async (_label, projection) => {
    const needed = charge(projection, false);
    const enough = await real.run(request(projection, { limits: { maxSteps: needed } }));
    expect(enough.completion).toEqual({ status: 'complete' });
    expect(enough.findings).toEqual([]);
    const short = await real.run(request(projection, { limits: { maxSteps: needed - 1 } }));
    expect(short.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(short.findings).toEqual([]);
  });

  it('refuses an input above maxElements or maxEdges before any worker starts', async () => {
    const beats = listen();
    const elements = await real.run(request(cliques, { limits: { maxElements: 5 } }));
    const edges = await real.run(request(cliques, { limits: { maxEdges: 5 } }));
    beats.close();
    expect(elements.completion).toEqual({ status: 'refused', code: 'limit-elements' });
    expect(edges.completion).toEqual({ status: 'refused', code: 'limit-edges' });
    expect([elements.findings, edges.findings]).toEqual([[], []]);
  });
});
