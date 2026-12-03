import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@neburyx-kit/contracts';
import { EvalError, missBudget, scoreCase, summarizeChecks, type CaseLabel, type Comparator, type Observation } from './index.ts';

const value = (v: JsonValue, caseId = 'c'): CaseLabel => ({ caseId, expect: { kind: 'value', value: v } });
const refusal = (causes?: string[], caseId = 'r'): CaseLabel => ({ caseId, expect: { kind: 'refusal', ...(causes === undefined ? {} : { causes }) } });
const answered = (v: JsonValue): Observation => ({ status: 'answered', value: v });
const refused = (cause: string): Observation => ({ status: 'refused', cause });
const failed = (cause: string): Observation => ({ status: 'failed', cause });
const miss = (label: CaseLabel, observation: Observation | undefined, options = {}) => {
  const score = scoreCase(label, observation, options);
  return score.verdict === 'miss' ? score.cause : score.verdict;
};

describe('an observation that is refused', () => {
  it('is refused with the code not-json for a value or a ranked item that is not JSON', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const bad of [Number.NaN, undefined, () => 1, cyclic, 1n]) {
      expect(() => scoreCase(value(1), answered(bad as never))).toThrowError(expect.objectContaining({ code: 'not-json' }));
    }
    expect(() => scoreCase({ caseId: 'k', expect: { kind: 'ranking', k: 1, relevant: [] } }, { status: 'ranked', items: [Number.NaN] })).toThrow(EvalError);
  });

  it('is refused with the code bad-observation for an empty cause', () => {
    expect(() => scoreCase(value(1), refused(''))).toThrowError(expect.objectContaining({ code: 'bad-observation' }));
  });

  it('is refused with the code bad-comparator for a comparator that throws or returns an empty cause', () => {
    const throwing: Comparator = () => {
      throw new Error('boom');
    };
    expect(() => scoreCase(value(1), answered(1), { compare: throwing })).toThrowError(expect.objectContaining({ code: 'bad-comparator' }));
    expect(() => scoreCase(value(1), answered(1), { compare: () => '' })).toThrowError(expect.objectContaining({ code: 'bad-comparator' }));
  });
});

describe('a value expectation', () => {
  it('is right for an equal value with the keys in any order', () => {
    expect(miss(value({ a: 1, b: [1, { c: 2 }] }), answered({ b: [1, { c: 2 }], a: 1 }))).toBe('right');
  });

  it.each([
    ['surrounding white space', 'K-7', ' K-7'],
    ['another case', 'K-7', 'k-7'],
    ['a number for text', '1', 1],
    ['an extra key', { a: 1 }, { a: 1, b: 2 }],
    ['a renamed key', { a: 1 }, { b: 1 }],
    ['another order of a list', [1, 2], [2, 1]],
    ['a shorter list', [1, 2], [1]],
  ])('is a miss wrong-value for %s', (_name, expected, got) => {
    expect(miss(value(expected), answered(got))).toBe('wrong-value');
  });

  it('keeps __proto__ as an ordinary key', () => {
    const left: JsonValue = JSON.parse('{"__proto__":{"x":1}}');
    expect(miss(value(left), answered(JSON.parse('{"__proto__":{"x":1}}')))).toBe('right');
    expect(miss(value(left), answered({}))).toBe('wrong-value');
  });

  it('is a miss with the observed cause for a refusal or a failure, and wrong-kind for a ranked list', () => {
    expect(miss(value(1), refused('no-intent'))).toBe('no-intent');
    expect(miss(value(1), failed('timeout'))).toBe('timeout');
    expect(miss(value(1), { status: 'ranked', items: [] })).toBe('wrong-kind');
  });

  it('is a miss no-reply with no observation, and the score carries the case id, group, slices and observed status', () => {
    const label: CaseLabel = { ...value(1, 'x'), group: 'g', slices: ['s1', 's2'] };
    expect(scoreCase(label, undefined)).toEqual({ caseId: 'x', kind: 'value', group: 'g', slices: ['s1', 's2'], observed: 'none', verdict: 'miss', cause: 'no-reply' });
    expect(scoreCase(label, refused('c')).observed).toBe('refused');
  });
});

describe('a refusal expectation', () => {
  it('is right for any refusal when no causes are given, and for a listed cause when they are', () => {
    expect(miss(refusal(), refused('anything'))).toBe('right');
    expect(miss(refusal(['no-intent']), refused('no-intent'))).toBe('right');
  });

  it('is a miss with the observed cause for another cause, a failure, and answered for an answer', () => {
    expect(miss(refusal(['no-intent']), refused('call-failed'))).toBe('call-failed');
    expect(miss(refusal(['no-intent']), failed('timeout'))).toBe('timeout');
    expect(miss(refusal(), answered({ intent: 'x' }))).toBe('answered');
    expect(miss(refusal(), { status: 'ranked', items: [] })).toBe('wrong-kind');
    expect(miss(refusal(), undefined)).toBe('no-reply');
  });

  it('keeps its accepted causes, sorted, on the score', () => {
    expect(scoreCase(refusal(['b', 'a']), refused('a')).expectedCauses).toEqual(['a', 'b']);
  });
});

describe('a host comparator', () => {
  const plan = (intent: string, entities: Record<string, string>) => ({ intent, entities });
  const verdict: Comparator = (expectation, observation) => {
    if (observation.status === 'refused') return expectation.kind === 'refusal' ? (observation.cause === 'no-intent' ? undefined : observation.cause) : observation.cause;
    if (observation.status !== 'answered' || expectation.kind !== 'value') return 'answered';
    const want = expectation.value as ReturnType<typeof plan>;
    const got = observation.value as ReturnType<typeof plan>;
    if (got.intent !== want.intent) return 'wrong-intent';
    const names = Object.keys(want.entities);
    return names.length === Object.keys(got.entities).length && names.every((name) => got.entities[name] === want.entities[name]) ? undefined : 'wrong-entities';
  };
  const run = (label: CaseLabel, observation: Observation | undefined) => scoreCase(label, observation, { compare: verdict });
  const expected = value(plan('find', { id: 'K-7' }), 'p');

  it('replaces the comparison and keeps its causes', () => {
    expect(run(expected, answered(plan('find', { id: 'K-7' }))).verdict).toBe('right');
    expect(run(expected, answered(plan('other', { id: 'K-7' }))).cause).toBe('wrong-intent');
    expect(run(expected, answered(plan('find', { id: 'K-8' }))).cause).toBe('wrong-entities');
    expect(run(expected, answered(plan('find', { id: ' K-7' }))).cause).toBe('wrong-entities');
    expect(run(expected, answered(plan('find', { id: 'K-7', more: 'x' }))).cause).toBe('wrong-entities');
    expect(run(expected, answered(plan('find', { other: 'K-7' }))).cause).toBe('wrong-entities');
    expect(run(expected, refused('bad-text')).cause).toBe('bad-text');
    expect(run(expected, undefined).cause).toBe('no-reply');
    expect(run(refusal(), refused('no-intent')).verdict).toBe('right');
    expect(run(refusal(), refused('call-failed')).cause).toBe('call-failed');
    expect(run(refusal(), answered(plan('find', { id: 'K-7' }))).cause).toBe('answered');
  });

  it('counts a plan answered with the cause no-intent in the summary', () => {
    const scores = [run(expected, refused('no-intent')), run(expected, answered(plan('find', { id: 'K-7' }))), run(refusal(), refused('no-intent'))];
    const summary = summarizeChecks(scores);
    expect(summary.kinds[0]).toMatchObject({ kind: 'value', cases: 2, right: 1, missed: 1, causes: [{ cause: 'no-intent', count: 1 }] });
  });

  it('keeps the causes of a host comparator: wrong-cause, failed (a cause the host gives a failure), wrong-types by trimmed lower-case set, wrong-candidates unordered', () => {
    const route: Comparator = (expectation, observation) => {
      if (observation.status !== 'answered' || expectation.kind !== 'value') return observation.status === 'refused' ? 'wrong-cause' : undefined;
      const want = expectation.value as { route?: string; placed?: boolean; types?: string[]; candidates?: string[] };
      const got = observation.value as typeof want;
      if (got.route !== want.route) return 'wrong-route';
      if (got.placed !== want.placed) return 'unplaced';
      const norm = (list: string[] = []): string => JSON.stringify([...new Set(list.map((name) => name.trim().toLowerCase()))].sort());
      if (norm(got.types) !== norm(want.types)) return 'wrong-types';
      const wanted = want.candidates ?? [];
      const offered = got.candidates ?? [];
      return offered.length === wanted.length && wanted.every((id) => offered.includes(id)) ? undefined : 'wrong-candidates';
    };
    const label = value({ route: 'plan', placed: true, types: ['Alpha', 'Beta'], candidates: ['a', 'b'] });
    const score = (observation: Observation) => scoreCase(label, observation, { compare: route }).cause;
    expect(score(answered({ route: 'plan', placed: true, types: [' alpha', 'BETA', 'beta'], candidates: ['b', 'a'] }))).toBeUndefined();
    expect(score(answered({ route: 'view', placed: true, types: ['alpha', 'beta'], candidates: ['a', 'b'] }))).toBe('wrong-route');
    expect(score(answered({ route: 'plan', placed: false, types: ['alpha', 'beta'], candidates: ['a', 'b'] }))).toBe('unplaced');
    expect(score(answered({ route: 'plan', placed: true, types: ['alpha'], candidates: ['a', 'b'] }))).toBe('wrong-types');
    expect(score(answered({ route: 'plan', placed: true, types: ['alpha', 'beta'], candidates: ['a'] }))).toBe('wrong-candidates');
    expect(score(refused('x'))).toBe('wrong-cause');
    expect(score(failed('failed'))).toBe('failed');
  });
});

describe('the summary of checks', () => {
  it('counts each kind in a fixed order, with its causes sorted by code unit, and refusals by accepted causes', () => {
    const scores = [
      scoreCase(value(1, 'a'), answered(1)),
      scoreCase(value(1, 'b'), answered(2)),
      scoreCase(value(1, 'c'), undefined),
      scoreCase(value(1, 'd'), refused('zeta')),
      scoreCase(value(1, 'e'), failed('alpha')),
      scoreCase(refusal(['x', 'y'], 'f'), refused('x')),
      scoreCase(refusal(['x', 'y'], 'g'), answered(1)),
      scoreCase(refusal(undefined, 'h'), refused('any')),
      scoreCase({ caseId: 'i', expect: { kind: 'ranking', k: 1, relevant: ['q'] } }, undefined),
    ];
    const summary = summarizeChecks(scores);
    expect(summary.kinds.map((kind) => kind.kind)).toEqual(['value', 'refusal', 'ranking']);
    expect(summary.kinds[0]).toEqual({ kind: 'value', cases: 5, right: 1, missed: 4, noReply: 1, causes: [{ cause: 'alpha', count: 1 }, { cause: 'no-reply', count: 1 }, { cause: 'wrong-value', count: 1 }, { cause: 'zeta', count: 1 }] });
    expect(summary.kinds[1]).toEqual({ kind: 'refusal', cases: 3, right: 2, missed: 1, noReply: 0, causes: [{ cause: 'answered', count: 1 }] });
    expect(summary.kinds[2]).toEqual({ kind: 'ranking', cases: 1, noReply: 1, causes: [{ cause: 'no-reply', count: 1 }] });
    expect(summary.refusals).toEqual([{ causes: [], total: 1, right: 1 }, { causes: ['x', 'y'], total: 2, right: 1 }]);
  });

  it('separates two accepted-cause lists even when a cause holds a comma', () => {
    const scores = [scoreCase(refusal(['a,b'], 'p'), refused('a,b')), scoreCase(refusal(['a', 'b'], 'q'), refused('a'))];
    expect(summarizeChecks(scores).refusals).toHaveLength(2);
  });
});

describe('the miss budget', () => {
  it.each([[0, 0], [12, 0], [13, 1], [20, 1], [27, 2], [100, 8]])('allows floor(8%% of %i) = %i misses', (total, allowed) => {
    expect(missBudget(total, 8)).toBe(allowed);
  });

  it('refuses a percent outside 0 to 100, a fractional percent, and a total that is not whole', () => {
    for (const [total, percent] of [[10, -1], [10, 101], [10, 8.5], [1.5, 8], [-1, 8], [Number.NaN, 8], [Number.MAX_SAFE_INTEGER, 8]] as const) {
      expect(() => missBudget(total, percent)).toThrowError(expect.objectContaining({ code: 'bad-budget' }));
    }
  });

  it('holds the targets: 25 of 27 and 19 of 20 are within, 24 of 27 and 18 of 20 are not', () => {
    for (const [plans, right, within] of [[27, 25, true], [27, 24, false], [20, 19, true], [20, 18, false]] as const) {
      expect(plans - right <= missBudget(plans, 8)).toBe(within);
    }
  });
});
