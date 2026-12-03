import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTracingSetting, clearTracingVariables, isTracingVariable, readTracingOptIn, resetTracingGuardForTest, restoreEnvironmentForTest, setEnvironmentForTest, snapshotEnvironmentForTest, tracingNotice } from './framework-guard.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const CANARY = 'canary-secret-value-7f3a';
const SWITCH = 'HOST_TRACING_SWITCH';

const OPERATOR_VARIABLES: Record<string, string> = {
  LANGSMITH_TRACING: 'true',
  LANGSMITH_API_KEY: `ls-${CANARY}`,
  LANGSMITH_ENDPOINT: 'https://tracing.example.test',
  LANGSMITH_PROJECT: 'cases',
  LANGSMITH_RUNS_ENDPOINTS: `[{"api_url":"https://${CANARY}.example.test"}]`,
  LANGCHAIN_TRACING_V2: 'true',
  LANGCHAIN_API_KEY: `lc-${CANARY}`,
  LANGCHAIN_VERBOSE: 'true',
};

/** Seeds the guard as a start would find it: the variables in the process environment, cleared at load. */
const seeded = (variables: Record<string, string> = OPERATOR_VARIABLES): void => {
  Object.assign(process.env, variables);
  clearTracingVariables();
};

beforeEach(resetTracingGuardForTest);
afterEach(resetTracingGuardForTest);

describe('the names the guard takes out of an environment', () => {
  it('are those of the LangSmith and LangChain stack, in any case, and nothing else', () => {
    for (const name of Object.keys(OPERATOR_VARIABLES)) expect(isTracingVariable(name)).toBe(true);
    expect(isTracingVariable('langsmith_tracing')).toBe(true);
    for (const name of [SWITCH, 'PATH', 'LANGUAGE', 'LANGGRAPH_API_URL', 'MY_LANGSMITH_TRACING']) expect(isTracingVariable(name)).toBe(false);
  });

  it('are removed from the given environment and the rest is left', () => {
    const env: Record<string, string | undefined> = { ...OPERATOR_VARIABLES, KEEP: 'yes', LANGUAGE: 'en', MY_LANGSMITH_TRACING: 'x' };
    clearTracingVariables(env);
    expect(env).toEqual({ KEEP: 'yes', LANGUAGE: 'en', MY_LANGSMITH_TRACING: 'x' });
  });
});

describe('the setting', () => {
  it('keeps everything out when off and reports the names found, never a value', () => {
    seeded();
    const outcome = applyTracingSetting(false);
    expect(outcome.state).toBe('off');
    expect(Object.keys(process.env).filter(isTracingVariable)).toEqual([]);
    const notice = tracingNotice(outcome, SWITCH) ?? '';
    for (const name of Object.keys(OPERATOR_VARIABLES)) expect(notice).toContain(name);
    expect(notice).toContain(SWITCH);
    expect(notice).not.toContain(CANARY);
    expect(notice).not.toContain('example.test');
  });

  it('says nothing when off and nothing was found', () => {
    expect(tracingNotice(applyTracingSetting(false), SWITCH)).toBeUndefined();
  });

  it('passes on only the supported variables when on, keeps them after a later clear, and names the others as ignored', () => {
    seeded();
    const outcome = applyTracingSetting(true);
    expect(outcome.state).toBe('on');
    expect(outcome.ignored).toEqual(['LANGCHAIN_API_KEY', 'LANGCHAIN_TRACING_V2', 'LANGCHAIN_VERBOSE', 'LANGSMITH_RUNS_ENDPOINTS']);
    const passed = ['LANGSMITH_API_KEY', 'LANGSMITH_ENDPOINT', 'LANGSMITH_PROJECT', 'LANGSMITH_TRACING'];
    expect(Object.keys(process.env).filter(isTracingVariable).sort()).toEqual(passed);
    Object.assign(process.env, { LANGCHAIN_VERBOSE: 'true', LANGSMITH_API_KEY: 'changed' });
    clearTracingVariables();
    expect(Object.keys(process.env).filter(isTracingVariable).sort()).toEqual(passed);
    expect(process.env['LANGSMITH_API_KEY']).toBe(`ls-${CANARY}`);
    const notice = tracingNotice(outcome, SWITCH) ?? '';
    expect(notice).toContain('is on');
    expect(notice).toContain('LANGCHAIN_VERBOSE');
    expect(notice).not.toContain(CANARY);
  });

  it.each([
    ['no variable', {}, ['LANGSMITH_TRACING', 'LANGSMITH_API_KEY', 'LANGSMITH_ENDPOINT']],
    ['no endpoint (the stack would use a service URL or a key of a file in the home folder)', { LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'k' }, ['LANGSMITH_ENDPOINT']],
    ['a tracing flag that is not true', { LANGSMITH_TRACING: 'false', LANGSMITH_API_KEY: 'k', LANGSMITH_ENDPOINT: 'https://tracing.example.test' }, ['LANGSMITH_TRACING']],
    ['only the older names', { LANGCHAIN_TRACING_V2: 'true', LANGCHAIN_API_KEY: 'k', LANGCHAIN_ENDPOINT: 'https://tracing.example.test' }, ['LANGSMITH_TRACING', 'LANGSMITH_API_KEY', 'LANGSMITH_ENDPOINT']],
  ])('is incomplete with %s, and sends nothing', (_name, variables, missing) => {
    seeded(variables);
    const outcome = applyTracingSetting(true);
    expect(outcome).toMatchObject({ state: 'incomplete', missing });
    expect(Object.keys(process.env).filter(isTracingVariable)).toEqual([]);
    expect(tracingNotice(outcome, SWITCH)).toContain('no traces are sent');
  });

  it('reads the switch of the name the host gives: only "on" opts in; "off", empty, blank and absent do not; anything else is a problem that names the switch only', () => {
    expect(readTracingOptIn({ [SWITCH]: 'on' }, SWITCH)).toEqual({ ok: true, optIn: true });
    for (const value of ['off', '', ' ', undefined]) expect(readTracingOptIn({ [SWITCH]: value }, SWITCH)).toEqual({ ok: true, optIn: false });
    expect(readTracingOptIn({ [SWITCH]: `true-${CANARY}` }, SWITCH)).toEqual({ ok: false, problem: `${SWITCH} must be on or off` });
    expect(readTracingOptIn({ OTHER: 'on' }, SWITCH)).toEqual({ ok: true, optIn: false });
  });
});

describe('the package loaded in a fresh process whose environment turns tracing on', () => {
  const entry = fileURLToPath(new URL('./index.ts', import.meta.url));
  const names = "Object.keys(process.env).filter((name) => /^(LANGSMITH|LANGCHAIN)_/i.test(name))";
  const probe = `
    import { spawnSync } from 'node:child_process';
    const before = ${names};
    await import(${JSON.stringify(entry)});
    const child = spawnSync(process.execPath, ['-e', 'console.log(JSON.stringify(${names}))'], { encoding: 'utf8' }).stdout.trim();
    console.log(JSON.stringify({ before, after: ${names}, read: process.env.LANGSMITH_API_KEY ?? null, inCopy: Object.keys({ ...process.env }).filter((name) => /^(LANGSMITH|LANGCHAIN)_/i.test(name)), child }));
  `;

  it('has none of the variables as soon as the package is imported, in the process, a copy of its environment and a child process', () => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { env: { PATH: process.env['PATH'] ?? '', ...OPERATOR_VARIABLES }, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    const seen: unknown = JSON.parse(run.stdout);
    expect(seen).toEqual({ before: expect.arrayContaining(['LANGSMITH_API_KEY', 'LANGCHAIN_TRACING_V2']), after: [], read: null, inCopy: [], child: '[]' });
  });

  it('changes nothing for any other variable: read, write, delete, enumerate, spread, assign and what a child process inherits are as without the guard', () => {
    const other = `
      import { spawnSync } from 'node:child_process';
      const snapshot = () => ({ keys: Object.keys(process.env).sort(), entries: Object.entries(process.env).sort(), spread: Object.keys({ ...process.env }).sort(), inOperator: 'KEEP_ME' in process.env, own: Object.hasOwn(process.env, 'KEEP_ME'), read: process.env.KEEP_ME });
      const raw = snapshot();
      await import(${JSON.stringify(entry)});
      const guarded = snapshot();
      process.env.NEW_ONE = '1';
      Object.assign(process.env, { NEW_TWO: '2' });
      process.env.KEEP_ME = 'changed';
      delete process.env.NEW_TWO;
      const child = JSON.parse(spawnSync(process.execPath, ['-e', 'console.log(JSON.stringify(process.env))'], { encoding: 'utf8' }).stdout);
      const inherited = JSON.parse(spawnSync(process.execPath, ['-e', 'console.log(JSON.stringify(process.env))'], { env: { ...process.env, EXTRA: 'x' }, encoding: 'utf8' }).stdout);
      console.log(JSON.stringify({ same: JSON.stringify(raw.keys.filter((name) => !/^(LANGSMITH|LANGCHAIN)_/i.test(name))) === JSON.stringify(guarded.keys), sameEntries: JSON.stringify(raw.entries.filter(([name]) => !/^(LANGSMITH|LANGCHAIN)_/i.test(name))) === JSON.stringify(guarded.entries), spread: guarded.spread.includes('KEEP_ME') && guarded.spread.length === guarded.keys.length, inOperator: guarded.inOperator, own: guarded.own, read: guarded.read, written: process.env.NEW_ONE, assigned: process.env.NEW_TWO ?? null, changed: process.env.KEEP_ME, child: { KEEP_ME: child.KEEP_ME, NEW_ONE: child.NEW_ONE, NEW_TWO: child.NEW_TWO ?? null, PATH: child.PATH !== undefined, tracing: Object.keys(child).filter((name) => /^(LANGSMITH|LANGCHAIN)_/i.test(name)) }, inherited: { EXTRA: inherited.EXTRA, KEEP_ME: inherited.KEEP_ME } }));
    `;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', other], { env: { PATH: process.env['PATH'] ?? '', KEEP_ME: 'kept', OTHER_ONE: 'o', ...OPERATOR_VARIABLES }, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(JSON.parse(run.stdout)).toEqual({ same: true, sameEntries: true, spread: true, inOperator: true, own: true, read: 'kept', written: '1', assigned: null, changed: 'changed', child: { KEEP_ME: 'changed', NEW_ONE: '1', NEW_TWO: null, PATH: true, tracing: [] }, inherited: { EXTRA: 'x', KEEP_ME: 'changed' } });
  });
});

describe('the guard\'s source', () => {
  it('names no product: the opt-in switch has no default name', () => {
    for (const name of ['framework-guard.ts', 'framework-guard-load.ts']) expect(readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8')).not.toMatch(/neburyx|assistant_tracing/iu);
  });
});

describe('the environment functions a test turn uses', () => {
  it('set only tracing variables and refuse any other name', () => {
    expect(() => setEnvironmentForTest({ LANGSMITH_TRACING: 'true', KEEP_ME: 'x' })).toThrow('KEEP_ME');
    expect(process.env['KEEP_ME']).toBeUndefined();
    expect(process.env['LANGSMITH_TRACING']).toBeUndefined();
  });

  it('snapshot and restore tracing variables only, and leave a variable another name changed during the turn as it is', () => {
    process.env['SNAPSHOT_OTHER'] = 'before';
    setEnvironmentForTest({ LANGCHAIN_VERBOSE: 'true' });
    const snapshot = snapshotEnvironmentForTest();
    expect(Object.keys(snapshot)).toEqual(['LANGCHAIN_VERBOSE']);
    process.env['SNAPSHOT_OTHER'] = 'during';
    process.env['SNAPSHOT_ADDED'] = 'added';
    setEnvironmentForTest({ LANGSMITH_API_KEY: 'k' });
    restoreEnvironmentForTest(snapshot);
    expect(process.env['LANGSMITH_API_KEY']).toBeUndefined();
    expect(process.env['LANGCHAIN_VERBOSE']).toBe('true');
    expect(process.env['SNAPSHOT_OTHER']).toBe('during');
    expect(process.env['SNAPSHOT_ADDED']).toBe('added');
    delete process.env['SNAPSHOT_OTHER'];
    delete process.env['SNAPSHOT_ADDED'];
    delete process.env['LANGCHAIN_VERBOSE'];
  });
});
