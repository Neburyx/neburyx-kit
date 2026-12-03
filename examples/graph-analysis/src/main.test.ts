import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { DEMOS, runDemos } from './main.ts';
import type { Demo } from './outcome.ts';
import { createDemoRunner } from './runner.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const entry = fileURLToPath(new URL('./main.ts', import.meta.url));
const summary = /^\d+ demos, \d+ checks, 0 failed$/m;

describe('runDemos', () => {
  it('refuses a seed that is not valid, with exit code 2 and the range', async () => {
    const result = await runDemos(DEMOS, '-3');
    expect(result.exitCode).toBe(2);
    expect(result.text).toContain('whole number from 0 to 4294967295');
  });

  it('exits 1 and counts the failure when a check fails', async () => {
    const failing: Demo = {
      name: 'planted',
      run: async (runner) => {
        const request = { algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 1 }, projection: { coverage: { scope: 'input', retrieved: { quality: 'exact', value: 0, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 }, nodes: [], edges: [], incompleteLinks: [] } };
        const result = await runner.run(request);
        return { outcomes: [{ title: 'planted', request, result, known: ['a wrong answer'], checks: [{ label: 'a planted wrong answer', ok: false }, { label: 'a true one', ok: true }] }], notes: [] };
      },
    };
    const result = await runDemos([failing]);
    expect(result.exitCode).toBe(1);
    expect(result.text).toContain('[FAILED] a planted wrong answer');
    expect(result.text).toMatch(/^1 demos, 2 checks, 1 failed$/m);
  });

  it('runs every demo in order with every check true, and gives the same bytes twice', async () => {
    const first = await runDemos(DEMOS);
    expect(first.exitCode).toBe(0);
    expect(first.text).toMatch(summary);
    expect(first.text).not.toContain('FAILED');
    expect((await runDemos(DEMOS)).text).toBe(first.text);
    expect(createDemoRunner()).toBeDefined();
  });
});

describe('the entry run as a process', () => {
  it.each([undefined, '7'])('exits 0 with the summary line and nothing on standard error for the seed %s', (seed) => {
    const result = spawnSync(process.execPath, [entry, ...(seed === undefined ? [] : [seed])], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toMatch(summary);
  });

  it('prints the same bytes on a second run', () => {
    const first = execFileSync(process.execPath, [entry], { encoding: 'utf8' });
    expect(execFileSync(process.execPath, [entry], { encoding: 'utf8' })).toBe(first);
  });

  it('refuses a seed that is not valid with exit code 2', () => {
    const result = spawnSync(process.execPath, [entry, 'abc'], { encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stdout).toContain('whole number from 0 to 4294967295');
  });
});
