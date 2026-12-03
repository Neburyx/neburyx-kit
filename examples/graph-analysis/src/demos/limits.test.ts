import { describe, expect, it, vi } from 'vitest';
import { projectionOf } from '../built.ts';
import { report } from '../report.ts';
import { createDemoRunner } from '../runner.ts';
import { CYCLE_EDGES } from './cycles.ts';
import { limitsDemo } from './limits.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createDemoRunner();

describe('the limits demo', () => {
  it('matches every stated answer', async () => {
    const { outcomes } = await limitsDemo.run(runner, 42);
    expect(outcomes).toHaveLength(4);
    for (const outcome of outcomes) expect(outcome.checks.filter((check) => !check.ok), outcome.title).toEqual([]);
  });

  it('refuses a projection one node over maxElements, with no finding', async () => {
    const result = await runner.run({ algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 3 }, projection: projectionOf(['n1', 'n2', 'n3', 'n4'], CYCLE_EDGES), limits: { maxElements: 3 } });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-elements' });
    expect(result.findings).toEqual([]);
  });

  it('writes the quality of every count and never an exact count of work left', async () => {
    const { outcomes } = await limitsDemo.run(runner, 42);
    const texts = outcomes.map(report);
    expect(texts[0]).toContain('partial: limit-cycles, lowerBound 1 (input)');
    expect(texts[1]).toContain('partial: limit-steps, unknown (input)');
    expect(texts[2]).toContain('completion: refused: limit-steps');
    expect(texts[3]).toContain('completion: refused: limit-elements');
    for (const text of texts.slice(0, 2)) expect(text).not.toMatch(/completion: partial: [^\n]*exact/);
  });

  it('marks the limit each run set for itself', async () => {
    const { outcomes } = await limitsDemo.run(runner, 42);
    const texts = outcomes.map(report);
    expect(texts[0]).toContain('maxCycles 1 (set for this run)');
    expect(texts[1]).toMatch(/maxSteps \d+ \(set for this run\)/);
    expect(texts[3]).toContain('maxElements 3 (set for this run)');
  });

  it('gives the same report twice', async () => {
    const first = (await limitsDemo.run(runner, 42)).outcomes.map(report).join('\n');
    expect((await limitsDemo.run(createDemoRunner(), 42)).outcomes.map(report).join('\n')).toBe(first);
  });
});
