import { describe, expect, it, vi } from 'vitest';
import { report } from '../report.ts';
import { createDemoRunner } from '../runner.ts';
import { communitiesDemo } from './communities.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createDemoRunner();

describe('the communities demo', () => {
  it('matches every stated answer for several seeds', async () => {
    for (const seed of [1, 42, 4294967295]) {
      const { outcomes } = await communitiesDemo.run(runner, seed);
      expect(outcomes).toHaveLength(3);
      for (const outcome of outcomes) expect(outcome.checks.filter((check) => !check.ok), `${seed} ${outcome.title}`).toEqual([]);
    }
  });

  it('shows the algorithm seed, the limits in force and the coverage', async () => {
    const text = (await communitiesDemo.run(runner, 42)).outcomes.map(report).join('\n');
    expect(text).toContain('{"seed":7}');
    expect(text).toContain('limits in force: maxElements 2000');
    expect(text).toContain('input coverage: retrieved exact');
  });

  it('refuses one step under the cost of building the graph, with no finding and no count', async () => {
    const { outcomes } = await communitiesDemo.run(runner, 42);
    const stopped = outcomes[2];
    expect(stopped?.result.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(stopped?.result.findings).toEqual([]);
    expect(stopped?.title).toContain('maxSteps');
  });

  it('gives the same report twice', async () => {
    const first = (await communitiesDemo.run(runner, 42)).outcomes.map(report).join('\n');
    expect((await communitiesDemo.run(createDemoRunner(), 42)).outcomes.map(report).join('\n')).toBe(first);
  });
});
