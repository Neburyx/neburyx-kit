import { generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { Outcome } from '../outcome.ts';
import { report } from '../report.ts';
import { createDemoRunner } from '../runner.ts';
import { sharedIdentifiersDemo } from './shared-identifiers.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createDemoRunner();

describe('the shared identifiers demo', () => {
  it.each([1, 42, 4294967295])('matches the known answer of the generated case for seed %i', async (seed) => {
    const { outcomes } = await sharedIdentifiersDemo.run(runner, seed);
    expect(outcomes).toHaveLength(1);
    const [outcome] = outcomes;
    expect(outcome?.checks.length).toBeGreaterThan(0);
    expect(outcome?.checks.filter((check) => !check.ok)).toEqual([]);
    expect(generate(seed).cases.some((entry) => entry.name === 'shared-identifiers')).toBe(true);
  });

  it('gives the same report twice for one seed', async () => {
    const first = (await sharedIdentifiersDemo.run(runner, 42)).outcomes.map(report).join('\n');
    const second = (await sharedIdentifiersDemo.run(createDemoRunner(), 42)).outcomes.map(report).join('\n');
    expect(second).toBe(first);
  });
});

describe('the report of that demo', () => {
  it('names the algorithm, the settings, the six limits, the coverage, the completion, every finding with its evidence, the known answer and each check', async () => {
    const [outcome] = (await sharedIdentifiersDemo.run(runner, 42)).outcomes;
    if (outcome === undefined) throw new Error('no outcome');
    const text = report(outcome);
    expect(text).toContain('algorithm: shared_identifiers 1.0.0');
    expect(text).toContain('settings: {"actorRole":"actor","identifierRole":"identifier","valueKey":"value"}');
    for (const name of ['maxElements 2000', 'maxEdges 10000', 'maxPathLength 4', 'maxCycles 1000', 'maxSteps 1000000', 'deadlineMs 5000']) expect(text).toContain(name);
    expect(text).toContain('input coverage: retrieved exact 6 (input); not retrieved exact 0 (not-retrieved); uncounted 0');
    expect(text).toContain('completion: complete');
    expect(text).toContain('counts: actors exact 3 (input), identifiers exact 1 (input)');
    expect(text).toContain('skipped: none');
    expect(text).toContain('known answer:');
    expect(text).not.toContain('FAILED');
    const evidenceLines = text.split('\n').filter((line) => line.trimStart().startsWith('{"form":"stored"'));
    expect(evidenceLines.length).toBe(outcome.result.findings.reduce((sum, finding) => sum + finding.evidence.length, 0));
  });

  it('marks a check that fails, and leaves the others', async () => {
    const [outcome] = (await sharedIdentifiersDemo.run(runner, 42)).outcomes;
    if (outcome === undefined) throw new Error('no outcome');
    const planted: Outcome = { ...outcome, checks: [...outcome.checks, { label: 'a planted wrong answer', ok: false }] };
    const text = report(planted);
    expect(text).toContain('[FAILED] a planted wrong answer');
    expect(text.split('[FAILED]').length - 1).toBe(1);
  });

  it('marks the limits a run sets for itself', async () => {
    const [outcome] = (await sharedIdentifiersDemo.run(runner, 42)).outcomes;
    if (outcome === undefined) throw new Error('no outcome');
    const text = report({ ...outcome, request: { ...outcome.request, limits: { maxSteps: 3 } } });
    expect(text).toContain('maxSteps 1000000 (set for this run)');
  });
});
