import { describe, expect, it } from 'vitest';
import { ratioOf, ratioToNumber, scoreCase, scoreRanking, summarizeRanking, type CaseLabel, type Matcher } from './index.ts';

const ranked = (items: unknown[]) => ({ status: 'ranked' as const, items: items as never });
const label = (caseId: string, relevant: string[], k = 3, extra: Partial<CaseLabel> = {}): CaseLabel => ({ caseId, expect: { kind: 'ranking', k, relevant }, ...extra });

describe('scoreRanking', () => {
  const list = ['a', 'x', 'b', 'y', 'c'];

  it.each([
    [1, { counted: 1, truePositives: 1, found: ['a'], precision: [1, 1], recall: [1, 3] }],
    [3, { counted: 3, truePositives: 2, found: ['a', 'b'], precision: [2, 3], recall: [2, 3] }],
    [5, { counted: 5, truePositives: 3, found: ['a', 'b', 'c'], precision: [3, 5], recall: [3, 3] }],
  ])('gives the known scores at k = %i', (k, want) => {
    const score = scoreRanking(list, ['a', 'b', 'c'], { k });
    expect(score).toMatchObject({ k, counted: want.counted, truePositives: want.truePositives, falsePositives: want.counted - want.truePositives, relevantTotal: 3, found: want.found });
    expect(score.precision).toEqual(ratioOf(want.precision[0] ?? 0, want.precision[1] ?? 0));
    expect(score.recall).toEqual(ratioOf(want.recall[0] ?? 0, want.recall[1] ?? 0));
  });

  it('refuses a matcher given without the case id', () => {
    expect(() => scoreRanking(['a'], ['a'], { k: 1, matches: () => true })).toThrowError(expect.objectContaining({ code: 'bad-options' }));
  });

  it('counts a repeat of a found id and padding as false positives, and an item beyond k as nothing', () => {
    const score = scoreRanking(['a', 'a', 'pad', 'b'], ['a', 'b'], { k: 3 });
    expect(score).toMatchObject({ counted: 3, truePositives: 1, falsePositives: 2, found: ['a'] });
  });

  it('leaves a ratio with no denominator undefined: no counted item, no relevant id', () => {
    const empty = scoreRanking([], ['a'], { k: 3 });
    expect(ratioToNumber(empty.precision)).toBeUndefined();
    expect(ratioToNumber(empty.recall)).toBe(0);
    const negative = scoreRanking(['p', 'q'], [], { k: 3 });
    expect(negative).toMatchObject({ counted: 2, truePositives: 0, falsePositives: 2 });
    expect(ratioToNumber(negative.recall)).toBeUndefined();
    expect(ratioToNumber(negative.precision)).toBe(0);
  });

  it('does not match the number 1 with the id "1" by default', () => {
    expect(scoreRanking([1], ['1'], { k: 1 }).truePositives).toBe(0);
    expect(scoreRanking(['1'], ['1'], { k: 1 }).truePositives).toBe(1);
  });

  it('uses a host matcher with the case id, over items that are lists, and lets an item find the first id not yet found', () => {
    const matches: Matcher = (item, id, caseId) => Array.isArray(item) && item.includes(id) && item.includes(caseId);
    const lead = ['s1', 'm1', 'm2'];
    expect(scoreRanking([lead], ['m1', 'm2'], { k: 3, matches, caseId: 's1' })).toMatchObject({ truePositives: 1, found: ['m1'] });
    expect(scoreRanking([lead], ['m1', 'm2'], { k: 3, matches, caseId: 's9' }).truePositives).toBe(0);
    expect(scoreRanking([lead, lead], ['m1', 'm2'], { k: 3, matches, caseId: 's1' }).found).toEqual(['m1', 'm2']);
  });

  it('refuses a k that is not a positive whole number, a repeated relevant id and a list that is not JSON', () => {
    for (const k of [0, -1, 1.5, Number.NaN]) expect(() => scoreRanking([], [], { k })).toThrowError(expect.objectContaining({ code: 'bad-k' }));
    expect(() => scoreRanking([], ['a', 'a'], { k: 1 })).toThrowError(expect.objectContaining({ code: 'duplicate-relevant-id' }));
    expect(() => scoreRanking([Number.NaN as never], [], { k: 1 })).toThrowError(expect.objectContaining({ code: 'not-json' }));
  });
});

describe('a ranking case', () => {
  it('carries the figures at the label k, with its case id, group and slices', () => {
    const score = scoreCase(label('c', ['a'], 2, { group: 'g', slices: ['s'] }), ranked(['x', 'a', 'a']));
    expect(score).toMatchObject({ caseId: 'c', kind: 'ranking', group: 'g', slices: ['s'], observed: 'ranked' });
    expect(score.ranking).toMatchObject({ k: 2, counted: 2, truePositives: 1 });
    expect(score.verdict).toBeUndefined();
  });

  it('has no counted item and the cause no-reply with no observation, the observed cause for a refusal or failure, and wrong-kind for an answer', () => {
    expect(scoreCase(label('c', ['a']), undefined)).toMatchObject({ cause: 'no-reply', observed: 'none', ranking: { counted: 0, found: [] } });
    expect(scoreCase(label('c', ['a']), { status: 'refused', cause: 'no-intent' })).toMatchObject({ cause: 'no-intent', observed: 'refused', ranking: { counted: 0 } });
    expect(scoreCase(label('c', ['a']), { status: 'failed', cause: 'timeout' }).cause).toBe('timeout');
    expect(scoreCase(label('c', ['a']), { status: 'answered', value: 'a' }).cause).toBe('wrong-kind');
  });

  it('is matched with the host matcher and its own case id', () => {
    const matches: Matcher = (item, id, caseId) => typeof item === 'string' && item === `${caseId}:${id}`;
    expect(scoreCase(label('c1', ['a']), ranked(['c1:a']), { matches }).ranking?.truePositives).toBe(1);
    expect(scoreCase(label('c2', ['a']), ranked(['c1:a']), { matches }).ranking?.truePositives).toBe(0);
  });
});

describe('the micro summary over a synthetic set at k = 3', () => {
  const scores = [
    scoreCase(label('p1', ['g1']), ranked(['g1', 'pad', 'pad2'])),
    scoreCase(label('p2', ['g2']), ranked(['g2', 'g2', 'pad'])),
    scoreCase(label('p3', ['g3']), ranked(['n1', 'n2', 'n3', 'g3'])),
    scoreCase(label('p4', ['g4']), undefined),
    scoreCase(label('n1', []), ranked(['x', 'y', 'z'])),
    scoreCase(label('n2', []), ranked(['q'])),
  ];

  it('gives precision as true positives over counted and recall as found over relevant, as the reference rules do', () => {
    const summary = summarizeRanking(scores);
    expect(summary).toMatchObject({ cases: 6, counted: 3 + 3 + 3 + 0 + 3 + 1, truePositives: 2, relevantTotal: 4, found: 2 });
    expect(summary.precision).toEqual(ratioOf(2, 13));
    expect(summary.recall).toEqual(ratioOf(2, 4));
  });

  it('is undefined when the sums have no denominator', () => {
    expect(ratioToNumber(summarizeRanking([]).precision)).toBeUndefined();
    expect(ratioToNumber(summarizeRanking([scoreCase(label('n', []), ranked([]))]).recall)).toBeUndefined();
  });
});

describe('the ratio', () => {
  it('refuses a fractional, unsafe or negative-denominator ratio and divides otherwise', () => {
    for (const [n, d] of [[1.5, 2], [1, 2.5], [1, -1], [Number.MAX_SAFE_INTEGER + 1, 1], [Number.NaN, 1]] as const) expect(() => ratioOf(n, d)).toThrowError(expect.objectContaining({ code: 'bad-ratio' }));
    expect(ratioToNumber(ratioOf(-1, 4))).toBe(-0.25);
    expect(ratioToNumber(ratioOf(0, 0))).toBeUndefined();
  });
});
