import { describe, expect, it, vi } from 'vitest';
import { report } from '../report.ts';
import { createDemoRunner } from '../runner.ts';
import { maskedValuesDemo } from './masked-values.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createDemoRunner();

describe('the masked values demo', () => {
  it.each([1, 42, 4294967295])('matches the known answer of the generated case for seed %i', async (seed) => {
    const { outcomes } = await maskedValuesDemo.run(runner, seed);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.checks.length).toBeGreaterThan(0);
    expect(outcomes[0]?.checks.filter((check) => !check.ok)).toEqual([]);
  });

  it('groups only the present value, counts the skipped values exactly and prints no other value text', async () => {
    const [outcome] = (await maskedValuesDemo.run(runner, 42)).outcomes;
    if (outcome === undefined) throw new Error('no outcome');
    expect(outcome.result.findings).toHaveLength(1);
    expect(outcome.result.findings[0]?.payload['basis']).toBe('value');
    expect(outcome.result.skipped).toEqual(
      expect.arrayContaining([
        { code: 'masked-value', count: { quality: 'exact', value: 3, scope: 'input' } },
        { code: 'unavailable-value', count: { quality: 'exact', value: 2, scope: 'input' } },
      ]),
    );
    const text = report(outcome);
    expect(text).toContain('skipped: masked-value exact 3 (input), unavailable-value exact 2 (input)');
    expect(text.match(/unique-/g)).toBeNull();
  });
});
