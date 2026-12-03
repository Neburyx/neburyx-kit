import { describe, expect, it } from 'vitest';
import { compareRuns, ratioOf, scoreCase, type CaseLabel, type CaseScore, type ScoredRun } from './index.ts';

const options = { seed: 20261201, resamples: 2000 };
const valueCase = (id: string, group: string | undefined, right: boolean, slices: string[] = []): CaseScore => {
  const label: CaseLabel = { caseId: id, ...(group === undefined ? {} : { group }), slices, expect: { kind: 'value', value: 1 } };
  return scoreCase(label, { status: 'answered', value: right ? 1 : 2 });
};
const run = (runId: string, cases: readonly CaseScore[], extra: Partial<ScoredRun> = {}): ScoredRun => ({ setId: 's', runId, cases, ...extra });
const code = (action: () => unknown): string | undefined => {
  try {
    action();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

// Twelve groups, each with one or more cases: [first right, second right] per case.
const PAIRS: [boolean, boolean][][] = [[[true, false]], [[false, false]], [[true, true], [true, false]], [[true, false], [false, true]], [[false, true]], [[true, false]], [[false, false], [true, false], [true, true]], [[true, true]], [[false, false]], [[true, false], [true, false]], [[false, true]], [[true, false]]];
const referenceRuns = (): [ScoredRun, ScoredRun] => {
  const first: CaseScore[] = [];
  const second: CaseScore[] = [];
  PAIRS.forEach((cases, index) => {
    const group = `g${String(index + 1).padStart(2, '0')}`;
    cases.forEach(([a, b], at) => {
      first.push(valueCase(`${group}-${at}`, group, a));
      second.push(valueCase(`${group}-${at}`, group, b));
    });
  });
  return [run('first', first), run('second', second)];
};

describe('the refusals of compareRuns', () => {
  const [a, b] = referenceRuns();

  it('refuses different set ids, and set hashes that differ or that only one run gives', () => {
    expect(code(() => compareRuns(a, { ...b, setId: 'other' }, { ...options, metric: 'right' }))).toBe('set-mismatch');
    expect(code(() => compareRuns({ ...a, setHash: 'h1' }, { ...b, setHash: 'h2' }, { ...options, metric: 'right' }))).toBe('set-mismatch');
    expect(code(() => compareRuns({ ...a, setHash: 'h1' }, b, { ...options, metric: 'right' }))).toBe('set-mismatch');
    expect(code(() => compareRuns({ ...a, setHash: 'h1' }, { ...b, setHash: 'h1' }, { ...options, metric: 'right' }))).toBeUndefined();
  });

  it('refuses different case ids, naming the first missing one, and pairs by id and not by position', () => {
    try {
      compareRuns(a, run('x', b.cases.slice(1)), { ...options, metric: 'right' });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: 'case-mismatch', detail: 'missing in second: g01-0' });
    }
    expect(compareRuns(a, run('reversed', [...b.cases].reverse()), { ...options, metric: 'right' }).difference).toEqual(compareRuns(a, b, { ...options, metric: 'right' }).difference);
  });

  it('names the first id missing from each side, and a repeated id within a run', () => {
    const extra = b.cases.slice(1).concat([{ ...b.cases[0], caseId: 'x9' } as never]);
    expect(() => compareRuns(a, run('x', extra), { ...options, metric: 'right' })).toThrowError(expect.objectContaining({ code: 'case-mismatch', detail: 'missing in first: x9; missing in second: g01-0' }));
    const repeated = [...b.cases.slice(0, -1), b.cases[0]] as typeof b.cases;
    expect(() => compareRuns(a, run('x', repeated), { ...options, metric: 'right' })).toThrowError(expect.objectContaining({ code: 'case-mismatch' }));
  });

  it('refuses a case with another group in the two runs', () => {
    const changed = b.cases.map((item) => (item.caseId === 'g01-0' ? { ...item, group: 'other' } : item));
    expect(code(() => compareRuns(a, run('x', changed), { ...options, metric: 'right' }))).toBe('group-mismatch');
  });

  it('refuses an empty slice, a case with no group and a positive denominator, and a rate with no denominator', () => {
    expect(code(() => compareRuns(a, b, { ...options, metric: 'right', slice: 'nothing' }))).toBe('no-cases');
    const loose = [valueCase('x', undefined, true)];
    expect(code(() => compareRuns(run('a', loose), run('b', loose), { ...options, metric: 'right' }))).toBe('case-without-group');
    expect(code(() => compareRuns(a, b, { ...options, metric: 'recall' }))).toBe('undefined-metric');
  });

  it('refuses a resample whose drawn groups have no denominator in a run, naming the resample', () => {
    const label = (id: string, group: string): CaseLabel => ({ caseId: id, group, expect: { kind: 'ranking', k: 3, relevant: ['a'] } });
    const scores = (items: string[][]): CaseScore[] => items.map((list, index) => scoreCase(label(`c${index}`, `g${index}`), { status: 'ranked', items: list }));
    const first = run('a', scores([['a'], [], []]));
    const second = run('b', scores([['a'], ['a'], ['a']]));
    try {
      compareRuns(first, second, { ...options, metric: 'precision' });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: 'undefined-resample' });
      expect(Number((error as { detail?: string }).detail)).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('the paired interval', () => {
  it('equals the reference paired interval on twelve synthetic groups', () => {
    const [a, b] = referenceRuns();
    const result = compareRuns(a, b, { ...options, metric: 'right' });
    expect(result.interval).toMatchObject({ low: ratioOf(-1, 15), high: ratioOf(10, 17), aboveZero: false, groups: 12 });
    expect(result.outcomes).toEqual({ kind: 'right', both: 3, onlyFirst: 8, onlySecond: 3, neither: 3 });
    expect(result.first).toEqual(ratioOf(11, 17));
    expect(result.second).toEqual(ratioOf(6, 17));
    expect(result.difference).toEqual(ratioOf(5, 17));
  });

  it('states a difference of exactly 3/10 for 16 against 10 right of 20 groups, with an interval above zero', () => {
    const first = Array.from({ length: 20 }, (_unused, index) => valueCase(`c${index}`, `g${String(index + 1).padStart(2, '0')}`, index < 16));
    const second = Array.from({ length: 20 }, (_unused, index) => valueCase(`c${index}`, `g${String(index + 1).padStart(2, '0')}`, index < 10));
    const result = compareRuns(run('a', first), run('b', second), { ...options, metric: 'right' });
    expect(result.difference).toEqual(ratioOf(3, 10));
    expect(result.interval).toMatchObject({ low: ratioOf(1, 10), high: ratioOf(1, 2), aboveZero: true });
    expect(result.outcomes).toEqual({ kind: 'right', both: 10, onlyFirst: 6, onlySecond: 0, neither: 4 });
  });

  it('is 0 with an interval of 0 to 0 for identical runs', () => {
    const [a] = referenceRuns();
    const result = compareRuns(a, run('copy', a.cases), { ...options, metric: 'right' });
    expect(result.difference).toEqual(ratioOf(0, 1));
    expect(result.interval).toMatchObject({ low: ratioOf(0, 1), high: ratioOf(0, 1), aboveZero: false });
  });

  it('uses the exact difference of the two rates when the denominators differ', () => {
    const label = (index: number): CaseLabel => ({ caseId: `c${index}`, group: `g${index + 1}`, expect: { kind: 'ranking', k: 3, relevant: ['a'] } });
    const make = (lists: string[][]): ScoredRun => run('r', lists.map((items, index) => scoreCase(label(index), { status: 'ranked', items })));
    const first = make([['a', 'x', 'y'], ['x', 'a'], ['a'], ['x', 'y', 'z'], ['a', 'b'], ['q']]);
    const second = make([['a'], ['x', 'y', 'z'], ['a', 'b', 'c'], ['x'], ['a', 'b', 'c'], ['x', 'a']]);
    const result = compareRuns(first, second, { ...options, metric: 'precision' });
    expect(result.first).toEqual(ratioOf(4, 12));
    expect(result.second).toEqual(ratioOf(4, 13));
    expect(result.difference).toEqual(ratioOf(1, 39));
    expect(result.interval).toMatchObject({ low: ratioOf(-13, 45), high: ratioOf(29, 88) });
    expect(result.outcomes.kind).toBe('rate');
  });

  it('leaves groupless negatives out and counts them', () => {
    const label = (id: string, relevant: string[], group?: string): CaseLabel => ({ caseId: id, ...(group === undefined ? {} : { group }), expect: { kind: 'ranking', k: 3, relevant } });
    const make = (a: string[], b: string[]): ScoredRun => run('r', [scoreCase(label('p', ['a'], 'g1'), { status: 'ranked', items: a }), scoreCase(label('n', []), { status: 'ranked', items: b }), scoreCase(label('p2', ['b'], 'g2'), { status: 'ranked', items: ['b'] })]);
    const result = compareRuns(make(['a'], ['x']), make(['z'], ['y']), { ...options, metric: 'recall' });
    expect(result.skipped).toBe(1);
    expect(result.difference).toEqual(ratioOf(1, 2));
  });

  it('leaves out cases of another kind under a ranking metric and a ranking case under right, and counts them', () => {
    const [a, b] = referenceRuns();
    const rank = scoreCase({ caseId: 'zz', group: 'gz', expect: { kind: 'ranking', k: 1, relevant: ['a'] } }, { status: 'ranked', items: ['a'] });
    const result = compareRuns(run('a', [...a.cases, rank]), run('b', [...b.cases, rank]), { ...options, metric: 'right' });
    expect(result.skipped).toBe(1);
    expect(result.first).toEqual(ratioOf(11, 17));
  });
});

describe('a slice', () => {
  const sliced = (right: boolean[]): CaseScore[] => right.map((value, index) => valueCase(`c${index}`, `g${index}`, value, index < 4 ? ['in'] : ['out']));

  it('compares only its cases and returns its status when the thresholds are given', () => {
    const first = run('a', sliced([true, true, true, false, false, false]));
    const second = run('b', sliced([true, false, false, false, true, true]));
    const result = compareRuns(first, second, { ...options, metric: 'right', slice: 'in', minCases: 4, minGroups: 5 });
    expect(result.difference).toEqual(ratioOf(1, 2));
    expect(result.slice).toEqual({ cases: 4, groups: 4, casesWithoutGroup: 0, judged: true, indicative: true, reasons: ['too-few-groups'] });
    expect(compareRuns(first, second, { ...options, metric: 'right', slice: 'in' }).slice).toBeUndefined();
  });
});
