import type { JsonObject, Projection } from '@neburyx-kit/contracts';
import { centralityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { AlgorithmContext, CooperativeAlgorithm } from './algorithm.ts';
import { BATCH_UNITS } from './centrality-work.ts';
import { betweennessCentrality } from './betweenness.ts';
import { degreeCentrality } from './degree.ts';
import { DEFAULT_LIMITS } from './limits.ts';
import { pagerank } from './pagerank.ts';
import { prepareInput } from './prepare.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ALGORITHMS: readonly CooperativeAlgorithm[] = [degreeCentrality, betweennessCentrality, pagerank];
const mixed: Projection = (() => {
  const found = generate(1, centralityCases).cases.find((entry) => entry.name === 'centrality-mixed');
  if (found === undefined) throw new Error('the generator has no centrality-mixed case');
  return found.projection;
})();
const chain = (length: number): Projection => {
  const ids = Array.from({ length }, (_, index) => `c-${String(index).padStart(4, '0')}`);
  return buildProjection({ nodes: ids.map((id) => node(id)), edges: ids.slice(1).map((id, index) => storedEdge(`e-${id}`, ids[index] ?? '', id)) });
};
const loopsOnly = buildProjection({ nodes: [node('a'), node('b')], edges: [storedEdge('l1', 'a', 'a'), storedEdge('l2', 'b', 'b')] });

type Event = { readonly kind: 'step'; readonly count: number; readonly granted: boolean } | { readonly kind: 'checkpoint' };

/** A context that records every call and grants steps until `maxSteps` is passed, as the runner's meter does. */
const instrument = (maxSteps: number) => {
  const events: Event[] = [];
  let total = 0;
  const context: AlgorithmContext = {
    read: { value: () => undefined, time: () => undefined },
    limits: { ...DEFAULT_LIMITS, maxSteps },
    step: (count = 1) => {
      total += count;
      const granted = total <= maxSteps;
      events.push({ kind: 'step', count, granted });
      return granted;
    },
    cycle: () => true,
    checkpoint: async () => {
      events.push({ kind: 'checkpoint' });
    },
  };
  return { context, events, total: () => total };
};

const drive = async (algorithm: CooperativeAlgorithm, projection: Projection, maxSteps: number, settings: JsonObject = {}) => {
  const rig = instrument(maxSteps);
  const output = await algorithm.run(prepareInput(projection), settings, rig.context);
  return { ...rig, output };
};

const runnerFor = (algorithm: CooperativeAlgorithm, clock: () => number = () => 0) => createAnalysisRunner({ registry: createAlgorithmRegistry([algorithm]), clock });
const request = (algorithm: CooperativeAlgorithm, projection: Projection, extra: Record<string, unknown> = {}) => ({ algorithm: algorithm.name, version: '1.0.0', projection, settings: {}, limits: {}, ...extra }) as never;

describe.each(ALGORITHMS)('$name: the step limit', (algorithm) => {
  it('refuses with limit-steps and no finding one step below its charge, and completes at exactly its charge', async () => {
    const full = await drive(algorithm, mixed, DEFAULT_LIMITS.maxSteps);
    const charge = full.total();
    expect(charge).toBeGreaterThan(1);
    expect(full.output.findings).toHaveLength(1);
    const runner = runnerFor(algorithm);
    const generous = await runner.run(request(algorithm, mixed));
    const exact = await runner.run(request(algorithm, mixed, { limits: { maxSteps: charge } }));
    const short = await runner.run(request(algorithm, mixed, { limits: { maxSteps: charge - 1 } }));
    expect(short.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(short.findings).toEqual([]);
    expect(exact.completion).toEqual({ status: 'complete' });
    expect({ ...exact, settings: undefined }).toEqual({ ...generous, settings: undefined });
    expect(exact.settings).toMatchObject({ limits: { maxSteps: charge } });
    expect(generous.settings).toMatchObject({ limits: { maxSteps: DEFAULT_LIMITS.maxSteps } });
  });

  it('refuses far below the work needed, and makes no step call after the first one that was refused', async () => {
    const run = await drive(algorithm, chain(600), 10);
    expect(run.output).toMatchObject({ findings: [], usable: false });
    const steps = run.events.filter((event) => event.kind === 'step');
    const firstRefused = steps.findIndex((event) => !event.granted);
    expect(firstRefused).toBeGreaterThanOrEqual(0);
    expect(steps).toHaveLength(firstRefused + 1);
    const lastCall = run.events.at(-1);
    expect(lastCall?.kind).toBe('step');
  });

  it('completes with no finding for self-loops only when the steps suffice, and is refused when they cannot cover the scan', async () => {
    const full = await drive(algorithm, loopsOnly, DEFAULT_LIMITS.maxSteps);
    expect(full.output.findings).toEqual([]);
    expect(full.output.usable).not.toBe(false);
    const runner = runnerFor(algorithm);
    const enough = await runner.run(request(algorithm, loopsOnly, { limits: { maxSteps: full.total() } }));
    expect(enough.completion).toEqual({ status: 'complete' });
    expect(enough.findings).toEqual([]);
    const short = await runner.run(request(algorithm, loopsOnly, { limits: { maxSteps: full.total() - 1 } }));
    expect(short.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(short.findings).toEqual([]);
  });

  it('reports to onProgress at its last checkpoint the whole charge it made', async () => {
    const full = await drive(algorithm, mixed, DEFAULT_LIMITS.maxSteps);
    const seen: number[] = [];
    await runnerFor(algorithm).run(request(algorithm, mixed, { onProgress: (progress: { steps: number }) => seen.push(progress.steps) }));
    expect(seen.at(-1)).toBe(full.total());
  });
});

describe.each(ALGORITHMS)('$name: cancellation and the deadline', (algorithm) => {
  it('is refused with cancelled and no finding when aborted from a checkpoint that has counted steps and has another ahead', async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const result = await runnerFor(algorithm).run(
      request(algorithm, mixed, {
        signal: controller.signal,
        onProgress: (progress: { steps: number }) => {
          seen.push(progress.steps);
          if (progress.steps > 0) controller.abort();
        },
      }),
    );
    expect(seen.some((steps) => steps > 0)).toBe(true);
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
  });

  it('is refused with deadline and no finding when the clock passes it from such a checkpoint', async () => {
    let now = 0;
    const result = await runnerFor(algorithm, () => now).run(
      request(algorithm, mixed, {
        onProgress: (progress: { steps: number }) => {
          if (progress.steps > 0) now += 1_000_000;
        },
      }),
    );
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
  });
});

describe.each([betweennessCentrality, pagerank])('$name: responsiveness', (algorithm) => {
  it('yields during the computation, so a handler scheduled mid-run completes before the run ends', async () => {
    let now = 0;
    let scheduled = false;
    let handledAt: number | undefined;
    let last = 0;
    const result = await runnerFor(algorithm, () => now).run(
      request(algorithm, chain(600), {
        limits: { maxSteps: 50_000_000 },
        onProgress: (progress: { steps: number }) => {
          last = progress.steps;
          if (progress.steps > 0 && !scheduled) {
            scheduled = true;
            now += 20;
            setImmediate(() => {
              handledAt = last;
            });
          }
        },
      }),
    );
    expect(result.completion).toEqual({ status: 'complete' });
    expect(handledAt).toBeDefined();
    expect(last).toBeGreaterThan(handledAt ?? Number.POSITIVE_INFINITY);
  });
});

describe.each(ALGORITHMS)('$name: checkpoint spacing', (algorithm) => {
  it(`charges at most ${BATCH_UNITS} units before the first checkpoint, between two and after the last, and ends on a checkpoint`, async () => {
    const run = await drive(algorithm, chain(600), 50_000_000);
    expect(run.output.findings).toHaveLength(1);
    const spans: number[] = [0];
    for (const event of run.events) {
      if (event.kind === 'checkpoint') spans.push(0);
      else spans[spans.length - 1] = (spans.at(-1) ?? 0) + event.count;
    }
    expect(spans.length).toBeGreaterThan(10);
    expect(Math.max(...spans)).toBeLessThanOrEqual(BATCH_UNITS);
    expect(run.events.at(-1)?.kind).toBe('checkpoint');
  });
});

describe.each(ALGORITHMS)('$name: a refusal inside any phase', (algorithm) => {
  it('stops at the first refused charge, whichever phase it falls in, with no later step call and no finding', async () => {
    const whole = (await drive(algorithm, chain(600), 50_000_000)).total();
    for (const share of [0.05, 0.3, 0.6, 0.9, 0.99]) {
      const run = await drive(algorithm, chain(600), Math.floor(whole * share));
      expect(run.output, `${share}`).toMatchObject({ findings: [], usable: false, notDone: [{ code: 'limit-steps' }] });
      const steps = run.events.filter((event) => event.kind === 'step');
      expect(steps.findIndex((event) => !event.granted), `${share}`).toBe(steps.length - 1);
    }
  });
});
