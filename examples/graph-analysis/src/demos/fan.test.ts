import { parseProjection } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { report } from '../report.ts';
import { createDemoRunner } from '../runner.ts';
import { fanDemo } from './fan.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createDemoRunner();

describe('the fan demo', () => {
  it('matches every stated answer', async () => {
    const { outcomes } = await fanDemo.run(runner, 42);
    expect(outcomes.length).toBeGreaterThan(0);
    for (const outcome of outcomes) expect(outcome.checks.filter((check) => !check.ok), outcome.title).toEqual([]);
  });

  it('gives the same report twice', async () => {
    const first = (await fanDemo.run(runner, 42)).outcomes.map(report).join('\n');
    expect((await fanDemo.run(createDemoRunner(), 42)).outcomes.map(report).join('\n')).toBe(first);
  });

  it('runs only projections that pass the contract\'s projection parse', async () => {
    const { outcomes } = await fanDemo.run(runner, 42);
    for (const outcome of outcomes) expect(parseProjection(outcome.request.projection).ok, outcome.title).toBe(true);
  });
});
