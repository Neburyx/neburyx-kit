import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JUDGE_MODULE, createCheckRunner, judgeInput, judgeSentences, parseJudged, type HeavyCheck, type JudgeInput, type Judged, type Sentence } from './index.ts';
import { neutralText, PARCELS } from './testing/neutral-text.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SLOW_MODULE = new URL('./testing/slow-check.ts', import.meta.url).href;
const WORKER = new URL('./check-worker.ts', import.meta.url);
const { held, cites } = neutralText(PARCELS);

function judgeCheck(inline: (input: JudgeInput) => Judged = judgeInput): HeavyCheck<JudgeInput, Judged> {
  return { name: 'judge-sentences', inline, module: JUDGE_MODULE, parse: parseJudged };
}

afterEach(() => vi.restoreAllMocks());

/** A runner whose first run of a check measures over its threshold, so that every later run goes to a worker. */
const workerRunner = () => createCheckRunner({ thresholdMs: -1, workerUrl: WORKER });

/**
 * Runs the check once in place, which records its measurement, then once more, which goes to a worker; returns that second outcome and how many workers it started. A fresh runner runs in place whatever its threshold, so a case
 * that ran once would never reach a worker.
 */
async function runInWorker(check: HeavyCheck<JudgeInput, Judged>, input: JudgeInput) {
  const runner = workerRunner();
  const started: Worker[] = [];
  const original = Worker.prototype.terminate;
  vi.spyOn(Worker.prototype, 'terminate').mockImplementation(function (this: Worker) {
    started.push(this);
    return original.call(this);
  });
  expect((await runner.run(check, input, { timeoutMs: 20_000 })).status).toBe('done');
  expect(started).toHaveLength(0);
  const outcome = await runner.run(check, input, { timeoutMs: 20_000 });
  expect(started).toHaveLength(1);
  return outcome;
}

const sentenceOf = (text: string, cite: readonly string[] = cites): Sentence => ({ text, cites: [...cite] });

describe('the module the package names for the answer check', () => {
  it('names the module that holds judgeInput, and that module exports it', async () => {
    expect(JUDGE_MODULE.exportName).toBe('judgeInput');
    const loaded: Record<string, unknown> = await import(JUDGE_MODULE.url);
    expect(loaded['judgeInput']).toBe(judgeInput);
  });

  it('refuses, as a failed worker, a result with a reason outside the ten or a removal count that differs from its list', async () => {
    const runner = workerRunner();
    for (const exportName of ['malformedReason', 'malformedCount']) {
      const check: HeavyCheck<{ readonly ms: number }, Judged> = { name: exportName, inline: () => ({ kept: [], removed: 0, rejected: [], keysStripped: 0, keysRemoved: 0, verdictFound: false }), module: { url: SLOW_MODULE, exportName }, parse: parseJudged };
      await runner.run(check, { ms: 0 }, { timeoutMs: 5000 });
      expect(await runner.run(check, { ms: 0 }, { timeoutMs: 5000 })).toEqual({ status: 'refused', reason: 'worker-failed' });
    }
  });

  it('reads none of those results directly, and reads a real result back equal after the structured clone a worker applies', () => {
    const badReason = { kept: [], removed: 1, rejected: [{ text: 'A sentence.', reason: 'not-a-reason' }], keysStripped: 0, keysRemoved: 0, verdictFound: false };
    const badCount = { kept: [], removed: 2, rejected: [{ text: 'A sentence.', reason: 'citation' }], keysStripped: 0, keysRemoved: 0, verdictFound: false };
    expect(parseJudged(badReason)).toBeUndefined();
    expect(parseJudged(badCount)).toBeUndefined();
    const judged = judgeSentences([sentenceOf('Item A is listed.'), sentenceOf('Item A is the largest of all.', ['n1'])], held, {});
    expect(parseJudged(structuredClone(judged))).toEqual(judged);
  });

  it('gives in a worker, with the real module, the result the engine gives in place, for a sentence kept and one removed', async () => {
    const input: JudgeInput = { sentences: [sentenceOf('Item A is listed.', ['n1', 's1']), sentenceOf('Item A holds 77 items.', ['n1']), sentenceOf('No citation here.', [])], text: held };
    const inPlace = judgeInput(input);
    expect(inPlace.removed).toBeGreaterThan(0);
    expect(inPlace.kept.length).toBeGreaterThan(0);
    expect(await runInWorker(judgeCheck(), input)).toEqual({ status: 'done', value: structuredClone(inPlace) });
  }, 30_000);

  it('runs the second run of the check in a worker, with the same result as the first', async () => {
    const runner = workerRunner();
    let inline = 0;
    const check = judgeCheck((input) => (inline += 1, judgeInput(input)));
    const input: JudgeInput = { sentences: [sentenceOf('Item A is listed.', ['n1']), sentenceOf('Item B holds 5 items.', ['n2'])], text: held };
    const first = await runner.run(check, input, { timeoutMs: 20_000 });
    const second = await runner.run(check, input, { timeoutMs: 20_000 });
    expect(inline).toBe(1);
    expect(second).toEqual(first);
    expect(first.status).toBe('done');
  }, 30_000);
});

describe('the answer check in a worker over generated sentences', () => {
  const WORDS = ['same', 'share', 'differ', 'largest', 'no', 'not', 'all', 'only', 'the', 'two', 'parcel', 'parcels', 'depot', 'Item A', 'Item B', 'Gamma', '10', '1,000', 'ship mode', 'shipMode', 'but', 'in view', 'among those read', 'at the top', ',', '.', '(n1)', 'n2', 'c1'];
  const generated = (seed: number, count: number): string[] => {
    let state = seed;
    const below = (limit: number): number => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * limit);
    };
    return Array.from({ length: count }, () => Array.from({ length: 1 + below(14) }, () => WORDS[below(WORDS.length)] ?? '').join(' '));
  };
  const sentences = generated(4242, 200).map((text, index) => sentenceOf(text, index % 3 === 0 ? ['n1', 'n2', 'e1', 's1'] : cites));

  it.each([{ tableRows: false }, { tableRows: true }])('gives the result of judgeSentences in place for 200 sentences, with tableRows $tableRows', async ({ tableRows }) => {
    const input: JudgeInput = { sentences, text: held, tableRows };
    const inPlace = judgeSentences(sentences, held, { tableRows });
    const outcome = await runInWorker(judgeCheck(), input);
    expect(outcome).toEqual({ status: 'done', value: structuredClone(inPlace) });
    expect(inPlace.removed).toBeGreaterThan(0);
  }, 60_000);
});
