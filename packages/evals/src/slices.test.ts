import { describe, expect, it } from 'vitest';
import { bySlice, sliceStatus, type Sliced } from './index.ts';

const score = (id: string, group: string | undefined, slices: string[]): Sliced & { id: string } => ({ id, ...(group === undefined ? {} : { group }), slices });

describe('bySlice', () => {
  const scores = [score('1', 'g1', ['b']), score('2', 'g2', ['a', 'b']), score('3', undefined, []), score('4', 'g3', ['a', 'a'])];

  it('holds a case in each slice that names it, in sorted order, and none for a case with no slice', () => {
    const slices = bySlice(scores);
    expect(slices.map((slice) => [slice.slice, slice.scores.map((item) => item.id)])).toEqual([['a', ['2', '4']], ['b', ['1', '2']]]);
  });
});

describe('sliceStatus', () => {
  const cases = (count: number, groups: number, ungrouped = 0) => [
    ...Array.from({ length: count - ungrouped }, (_unused, index) => score(`c${index}`, `g${index % groups}`, ['s'])),
    ...Array.from({ length: ungrouped }, (_unused, index) => score(`u${index}`, undefined, ['s'])),
  ];

  it('is judged and not indicative at exactly the thresholds', () => {
    expect(sliceStatus(cases(30, 30), { minCases: 30, minGroups: 30 })).toEqual({ cases: 30, groups: 30, casesWithoutGroup: 0, judged: true, indicative: false, reasons: [] });
  });

  it('is not judged below minCases, and indicative below minGroups, with the reasons', () => {
    expect(sliceStatus(cases(29, 29), { minCases: 30, minGroups: 30 })).toMatchObject({ judged: false, indicative: true, reasons: ['too-few-cases', 'too-few-groups'] });
    expect(sliceStatus(cases(40, 12), { minCases: 30, minGroups: 30 })).toMatchObject({ cases: 40, groups: 12, judged: true, indicative: true, reasons: ['too-few-groups'] });
    expect(sliceStatus(cases(45, 45), { minCases: 30, minGroups: 30 })).toMatchObject({ judged: true, indicative: false });
  });

  it('is not judged with no case at all', () => {
    expect(sliceStatus([], { minCases: 1, minGroups: 1 })).toMatchObject({ cases: 0, groups: 0, judged: false, indicative: true });
  });

  it('counts a case with no group as no group and says how many there were', () => {
    expect(sliceStatus(cases(10, 5, 4), { minCases: 5, minGroups: 5 })).toMatchObject({ cases: 10, groups: 5, casesWithoutGroup: 4 });
  });

  it('counts only the cases the host accepts, for cases and groups alike', () => {
    const mixed = [score('p1', 'g1', ['s']), score('p2', 'g2', ['s']), score('n1', 'g3', ['s'])];
    expect(sliceStatus(mixed, { minCases: 2, minGroups: 2, counts: (item) => item.id.startsWith('p') })).toMatchObject({ cases: 2, groups: 2, judged: true, indicative: false });
    expect(sliceStatus(mixed, { minCases: 2, minGroups: 2, counts: (item) => item.id.startsWith('n') })).toMatchObject({ cases: 1, groups: 1, judged: false });
  });

  it('refuses a threshold that is not a whole number of at least 1', () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => sliceStatus([], { minCases: bad, minGroups: 1 })).toThrowError(expect.objectContaining({ code: 'bad-threshold' }));
      expect(() => sliceStatus([], { minCases: 1, minGroups: bad })).toThrowError(expect.objectContaining({ code: 'bad-threshold' }));
    }
  });
});
