import { describe, expect, it } from 'vitest';
import { groupedBootstrap, ratioOf, scoreCase, tallyByGroup, type CaseLabel, type GroupTally } from './index.ts';

// Twelve synthetic groups; flags per group were fed to an independent implementation of the same method (sorted groups, one seeded generator, nearest rank).
const FLAGS: [string, number, number][] = [['g01', 1, 1], ['g02', 0, 1], ['g03', 2, 2], ['g04', 1, 2], ['g05', 0, 1], ['g06', 1, 1], ['g07', 1, 3], ['g08', 1, 1], ['g09', 0, 1], ['g10', 2, 2], ['g11', 0, 1], ['g12', 1, 1]];
const tallies = (): GroupTally[] => FLAGS.map(([group, numerator, denominator]) => ({ group, numerator, denominator }));
const options = { seed: 20261201, resamples: 2000 };

describe('groupedBootstrap', () => {
  it('returns the nearest-rank endpoints of the independent computation, as reduced ratios, with the estimate over all groups', () => {
    const result = groupedBootstrap(tallies(), options);
    expect(result).toMatchObject({ low: ratioOf(5, 14), high: ratioOf(9, 11), groups: 12, excluded: [], resamples: 2000, seed: 20261201, lowPermille: 25, highPermille: 975 });
    expect(result.estimate).toEqual(ratioOf(10, 17));
    expect(groupedBootstrap(tallies(), { seed: 1, resamples: 2000 })).toMatchObject({ low: ratioOf(6, 17), high: ratioOf(14, 17) });
    expect(groupedBootstrap(tallies(), { seed: 7, resamples: 50 })).toMatchObject({ low: ratioOf(5, 14), high: ratioOf(5, 6) });
  });

  it('is as the nearest-rank formula says for 1, 2 and 3 resamples', () => {
    const at = (resamples: number) => groupedBootstrap(tallies(), { seed: 20261201, resamples });
    expect(at(1)).toMatchObject({ low: ratioOf(7, 10), high: ratioOf(7, 10) });
    expect(at(2)).toMatchObject({ low: ratioOf(5, 8), high: ratioOf(7, 10) });
    expect(at(3)).toMatchObject({ low: ratioOf(5, 8), high: ratioOf(7, 10) });
  });

  it('gives the identical result for the same input, and for the groups in another order', () => {
    expect(groupedBootstrap([...tallies()].reverse(), options)).toEqual(groupedBootstrap(tallies(), options));
    expect(groupedBootstrap(tallies(), options)).toEqual(groupedBootstrap(tallies(), options));
  });

  it('draws differently for another seed', () => {
    const other = groupedBootstrap(tallies(), { seed: 2, resamples: 2000 });
    expect(other).not.toEqual(groupedBootstrap(tallies(), options));
  });

  it('leaves out a group with a zero denominator and lists it', () => {
    const result = groupedBootstrap([...tallies(), { group: 'g99', numerator: 0, denominator: 0 }], options);
    expect(result.excluded).toEqual(['g99']);
    expect(result).toMatchObject({ low: ratioOf(5, 14), high: ratioOf(9, 11), groups: 12 });
  });

  it.each([
    ['no group with a denominator', [{ group: 'a', numerator: 0, denominator: 0 }], options, 'no-groups'],
    ['no group at all', [], options, 'no-groups'],
    ['resamples 0', tallies(), { seed: 1, resamples: 0 }, 'bad-resamples'],
    ['resamples above the limit', tallies(), { seed: 1, resamples: 1000001 }, 'bad-resamples'],
    ['resamples not whole', tallies(), { seed: 1, resamples: 1.5 }, 'bad-resamples'],
    ['a negative tally', [{ group: 'a', numerator: -1, denominator: 1 }], options, 'bad-tally'],
    ['a fractional tally', [{ group: 'a', numerator: 0.5, denominator: 1 }], options, 'bad-tally'],
    ['a duplicate group', [...tallies(), { group: 'g01', numerator: 0, denominator: 1 }], options, 'duplicate-group'],
    ['sums that are not safe whole numbers', [{ group: 'a', numerator: Number.MAX_SAFE_INTEGER, denominator: Number.MAX_SAFE_INTEGER }, { group: 'b', numerator: 1, denominator: 1 }], options, 'too-large'],
    ['a bad seed', tallies(), { seed: -1, resamples: 10 }, 'bad-seed'],
  ])('refuses %s with the code %s', (_name, input, given, code) => {
    expect(() => groupedBootstrap(input, given)).toThrowError(expect.objectContaining({ code }));
  });

  it('uses the permille values it is given, and refuses ones outside 0 to 1000 or with low not below high', () => {
    expect(groupedBootstrap(tallies(), { ...options, lowPermille: 0, highPermille: 1000 }).low.numerator).toBeLessThanOrEqual(groupedBootstrap(tallies(), options).low.numerator);
    for (const [lowPermille, highPermille] of [[-1, 975], [25, 1001], [500, 500], [600, 400], [0.5, 900]] as const) {
      expect(() => groupedBootstrap(tallies(), { ...options, lowPermille, highPermille })).toThrowError(expect.objectContaining({ code: 'bad-permille' }));
    }
  });
});

describe('tallyByGroup', () => {
  const ranking = (caseId: string, relevant: string[], group?: string): CaseLabel => ({ caseId, ...(group === undefined ? {} : { group }), expect: { kind: 'ranking', k: 3, relevant } });
  const ranked = (items: string[]) => ({ status: 'ranked' as const, items });
  const scores = [
    scoreCase(ranking('p1', ['a'], 'g1'), ranked(['a', 'x'])),
    scoreCase(ranking('p2', ['b'], 'g1'), ranked(['z'])),
    scoreCase(ranking('p3', ['c'], 'g2'), ranked(['c'])),
    scoreCase(ranking('n1', []), ranked(['q', 'r'])),
  ];

  it('sums recall and precision per group, and skips a case with no group and a zero denominator', () => {
    const recall = tallyByGroup(scores.slice(0, 3).concat(scores[3] ?? []), 'recall');
    expect(recall.tallies).toEqual([{ group: 'g1', numerator: 1, denominator: 2 }, { group: 'g2', numerator: 1, denominator: 1 }]);
    expect(recall.skipped).toBe(1);
    expect(tallyByGroup(scores.slice(0, 3), 'precision').tallies).toEqual([{ group: 'g1', numerator: 1, denominator: 3 }, { group: 'g2', numerator: 1, denominator: 1 }]);
  });

  it('refuses a case with no group and a positive denominator, naming the case', () => {
    expect(() => tallyByGroup(scores, 'precision')).toThrowError(expect.objectContaining({ code: 'case-without-group', detail: 'n1' }));
  });

  it('skips a ranking case under right, and a case of another kind under recall', () => {
    const value = scoreCase({ caseId: 'v', group: 'g9', expect: { kind: 'value', value: 1 } }, { status: 'answered', value: 1 });
    expect(tallyByGroup([...scores.slice(0, 3), value], 'right')).toEqual({ tallies: [{ group: 'g9', numerator: 1, denominator: 1 }], skipped: 3 });
    expect(tallyByGroup([value], 'recall')).toEqual({ tallies: [], skipped: 1 });
  });
});
