import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { StatementCheckCaseError, StatementCheckError, judgeSentences, lengthLimitCheck, runStatementCheckCases, runStatementCheckContract, type CheckedText, type StatementCheck } from './index.ts';

const TEXT: CheckedText = {
  text: 'n1: Basket A (id a1)\nn2: Basket B (id b2)',
  keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
  lines: new Map([['n1', 'Basket A (id a1)'], ['n2', 'Basket B (id b2)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};
const refusing = (name: string, reason: StatementCheck['reason'], when: (text: string) => boolean): StatementCheck => ({ name, reason, refuses: (sentence) => when(sentence.text) });
const LISTED = { text: 'Basket A is listed.', cites: ['n1'] };
const OTHER = { text: 'Basket B is listed.', cites: ['n2'] };

describe('a statement check that cannot be accepted', () => {
  it.each([
    ['an empty name', [refusing('', 'name', () => false)], 'empty-name'],
    ['a name used twice', [refusing('same', 'name', () => false), refusing('same', 'number', () => false)], 'duplicate-name'],
    ['a reason outside the ten', [{ name: 'odd', reason: 'because' as never, refuses: () => false }], 'unknown-reason'],
  ])('is refused for %s before any sentence is judged', (_label, checks, fault) => {
    let judged = 0;
    const spy = { name: 'spy', reason: 'name' as const, refuses: () => ((judged += 1), false) };
    expect(() => judgeSentences([LISTED], TEXT, { statementChecks: [spy, ...checks] })).toThrow(StatementCheckError);
    expect(judged).toBe(0);
    try {
      judgeSentences([LISTED], TEXT, { statementChecks: checks });
    } catch (error) {
      expect(error instanceof StatementCheckError && error.fault).toBe(fault);
    }
  });

  it('throws a named error and returns no partial result when it throws', () => {
    const broken: StatementCheck = { name: 'broken', reason: 'name', refuses: () => { throw new Error('boom'); } };
    let caught: unknown;
    try {
      judgeSentences([LISTED, OTHER], TEXT, { statementChecks: [broken] });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(StatementCheckError);
    expect(caught instanceof StatementCheckError && caught.check).toBe('broken');
    expect(caught instanceof StatementCheckError && caught.fault).toBe('threw');
  });
});

describe('what an added check may do', () => {
  it('is not run for a sentence the built-in checks removed, which stays removed', () => {
    const seen: string[] = [];
    const watching: StatementCheck = { name: 'watching', reason: 'name', refuses: (sentence) => (seen.push(sentence.text), false) };
    const judged = judgeSentences([{ text: 'Basket A is listed.', cites: ['n9'] }, OTHER], TEXT, { statementChecks: [watching] });
    expect(seen).toEqual(['Basket B is listed.']);
    expect(judged.rejected).toEqual([{ text: 'Basket A is listed.', reason: 'citation' }]);
  });

  it('removes a sentence the built-in checks kept, with its reason, its submitted text and one count', () => {
    const judged = judgeSentences([LISTED, OTHER], TEXT, { statementChecks: [refusing('b', 'comparison', (text) => text.includes('Basket B'))] });
    expect(judged.kept).toEqual([LISTED]);
    expect(judged.rejected).toEqual([{ text: 'Basket B is listed.', reason: 'comparison' }]);
    expect(judged.removed).toBe(1);
  });

  it('lets the first check that refuses decide', () => {
    const judged = judgeSentences([LISTED], TEXT, { statementChecks: [refusing('first', 'number', () => true), refusing('second', 'name', () => true)] });
    expect(judged.rejected[0]?.reason).toBe('number');
  });

  it('follows the reasons key and verdict in the counters', () => {
    expect(judgeSentences([LISTED], TEXT, { statementChecks: [refusing('k', 'key', () => true)] })).toMatchObject({ keysRemoved: 1, verdictFound: false });
    expect(judgeSentences([LISTED], TEXT, { statementChecks: [refusing('v', 'verdict', () => true)] })).toMatchObject({ keysRemoved: 0, verdictFound: true });
  });

  it('counts a stripped key only for a sentence that is kept', () => {
    const withKey = { text: 'Basket A is listed (n1).', cites: ['n1'] };
    expect(judgeSentences([withKey], TEXT, { statementChecks: [refusing('x', 'name', () => false)] }).keysStripped).toBe(1);
    expect(judgeSentences([withKey], TEXT, { statementChecks: [refusing('x', 'name', () => true)] }).keysStripped).toBe(0);
  });

  it('removes the sentence that depends on a refused one with the same reason, and a key or verdict reason as a citation', () => {
    const rest = { text: 'The rest are listed too.', cites: ['n1'] };
    const first = judgeSentences([LISTED, rest], TEXT, { statementChecks: [refusing('n', 'number', (text) => text.startsWith('Basket'))] });
    expect(first.rejected.map((each) => each.reason)).toEqual(['number', 'number']);
    const second = judgeSentences([LISTED, rest], TEXT, { statementChecks: [refusing('v', 'verdict', (text) => text.startsWith('Basket'))] });
    expect(second.rejected.map((each) => each.reason)).toEqual(['verdict', 'citation']);
  });

  it('changes nothing with no check and with an empty list', () => {
    const sentences = [LISTED, { text: 'Basket A has 7311 rows.', cites: ['n1'] }, { text: 'Basket B is guilty.', cites: ['n2'] }];
    const bare = judgeSentences(sentences, TEXT);
    expect(judgeSentences(sentences, TEXT, { statementChecks: [] })).toEqual(bare);
    expect(bare.rejected.map((each) => each.reason)).toEqual(['number', 'verdict']);
    expect(bare.kept).toEqual([LISTED]);
  });
});

describe('the cases of a check', () => {
  const limit = lengthLimitCheck(20);

  it('passes the sample check its own cases', () => {
    expect(runStatementCheckCases(limit, [
      { name: 'a short sentence is kept', sentence: LISTED, checked: TEXT, expected: { verdict: 'kept' } },
      { name: 'a long sentence is removed', sentence: { text: 'Basket A is listed, as the text sent says it is.', cites: ['n1'] }, checked: TEXT, expected: { verdict: 'removed', reason: 'citation' } },
    ])).toBe(2);
  });

  it('fails with the name of the case on a wrong verdict and on a wrong reason', () => {
    const long = { text: 'Basket A is listed, as the text sent says it is.', cites: ['n1'] };
    expect(() => runStatementCheckCases(limit, [{ name: 'expects it kept', sentence: long, checked: TEXT, expected: { verdict: 'kept' } }])).toThrow(/expects it kept/u);
    expect(() => runStatementCheckCases(limit, [{ name: 'expects a name', sentence: long, checked: TEXT, expected: { verdict: 'removed', reason: 'name' } }])).toThrow(StatementCheckCaseError);
    expect(() => runStatementCheckCases(limit, [{ name: 'expects removal', sentence: LISTED, checked: TEXT, expected: { verdict: 'removed', reason: 'citation' } }])).toThrow(/expects removal/u);
  });
});

describe('the contract cases the package ships', () => {
  it('pass a check that refuses nothing, the sample check and a check that refuses what it sees', () => {
    expect(runStatementCheckContract(refusing('nothing', 'name', () => false))).toBeGreaterThan(0);
    expect(runStatementCheckContract(lengthLimitCheck(5))).toBeGreaterThan(0);
    expect(runStatementCheckContract(refusing('all', 'comparison', () => true))).toBeGreaterThan(0);
  });

  it('fail, naming the case, for a check that throws', () => {
    let caught: unknown;
    try {
      runStatementCheckContract({ name: 'broken', reason: 'name', refuses: () => { throw new Error('boom'); } });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(StatementCheckCaseError);
    expect(caught instanceof StatementCheckCaseError && caught.caseName).toBe('a sentence the built-in checks keep');
    expect(caught instanceof Error && caught.cause).toBeInstanceOf(StatementCheckError);
  });
});

describe('what the package loads', () => {
  const RUNNER_BUILT_INS = /from 'node:(?:worker_threads|os|perf_hooks)'/gu;
  const WORKER_SCRIPT = 'check-worker.ts';

  it('reads no file and opens no connection in production code, and loads a module by a computed name in the worker script alone', () => {
    const sources = readdirSync(new URL('.', import.meta.url)).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
    for (const file of sources) {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8');
      const withoutRunnerBuiltIns = text.replace(RUNNER_BUILT_INS, '');
      expect(withoutRunnerBuiltIns, file).not.toMatch(/from 'node:|\bfetch\(|\brequire\(/u);
      if (file !== WORKER_SCRIPT) expect(text, file).not.toMatch(/\bimport\(/u);
    }
  });

  it('imports the three built-in modules of the runner in the runner and its worker script only', () => {
    const importers = readdirSync(new URL('.', import.meta.url))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) => /from 'node:(?:worker_threads|os|perf_hooks)'/u.test(readFileSync(new URL(file, import.meta.url), 'utf8')));
    expect(importers.sort()).toEqual(['check-runner.ts', 'check-worker.ts']);
  });
});
