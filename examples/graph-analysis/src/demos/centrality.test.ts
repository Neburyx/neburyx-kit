import { describe, expect, it, vi } from 'vitest';
import { report } from '../report.ts';
import { createDemoRunner } from '../runner.ts';
import { centralityDemo } from './centrality.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createDemoRunner();

describe('the centrality demo', () => {
  it.each([1, 42, 4294967295])('matches every stated answer of the ring, the star and the chain for seed %i', async (seed) => {
    const { outcomes } = await centralityDemo.run(runner, seed);
    expect(outcomes.length).toBeGreaterThan(0);
    for (const outcome of outcomes) expect(outcome.checks.filter((check) => !check.ok), outcome.title).toEqual([]);
  });

  it('does not run a measure the case states no answer for, and says so', async () => {
    const { outcomes, notes } = await centralityDemo.run(runner, 42);
    expect(notes).toContain('centrality-chain: no stated pagerank answer, so pagerank is not run on it');
    expect(outcomes.some((outcome) => outcome.title.startsWith('pagerank on centrality-chain'))).toBe(false);
    expect(outcomes.some((outcome) => outcome.title.startsWith('degree on centrality-star'))).toBe(true);
    expect(notes.some((note) => note.startsWith('centrality-star: no stated degree'))).toBe(false);
  });

  it('shows the one-iteration runs: converged for the ring, not for the star, each after 1 iteration', async () => {
    const { outcomes } = await centralityDemo.run(runner, 42);
    const one = outcomes.filter((outcome) => outcome.title.startsWith('pagerank') && outcome.title.includes('"maxIterations":1'));
    const converged = one.map((outcome) => [outcome.title.split(' ')[2], outcome.result.findings[0]?.payload['converged'], outcome.result.findings[0]?.payload['iterations']]);
    expect(converged).toEqual(expect.arrayContaining([['centrality-ring', true, 1], ['centrality-star', false, 1]]));
    const first = one[0];
    if (first === undefined) throw new Error('no one-iteration run');
    expect(report(first)).toContain('"iterations":1');
  });

  it('fails a check when a stated answer is wrong', async () => {
    const { outcomes } = await centralityDemo.run(runner, 42);
    const outcome = outcomes[0];
    if (outcome === undefined) throw new Error('no outcome');
    expect(report({ ...outcome, checks: [...outcome.checks, { label: 'planted', ok: false }] })).toContain('[FAILED] planted');
  });
});
