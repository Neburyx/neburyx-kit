import { describe, expect, it } from 'vitest';
import { run } from '../../test-support/run.ts';
import { generateScreeningSet } from './index.ts';

const set = generateScreeningSet({ seed: 20261203, entries: 400, cases: 60 });

describe('screening a generated list', () => {
  it('gives each case its stored matches: entry, matcher, score, reasons and explanation, with the list provenance and version on each', () => {
    for (const item of set.cases) {
      const result = run([set.list], item.query, { threshold: item.threshold, limit: 100 });
      expect(result.matches.map((match) => ({ entryId: match.entryId, matcherId: match.matcher.id, score: match.score, reasons: match.reasons, explanation: match.explanation })), item.id).toEqual(item.expected);
      for (const match of result.matches) {
        expect(match.listId).toBe(set.list.listId);
        expect(match.version).toBe(set.list.version);
        expect(match.provenance).toEqual(set.list.provenance);
      }
    }
  });

  it('finds the exact, reordered, edited and identifier cases, and nothing for the absent ones', () => {
    for (const item of set.cases) {
      if (item.kind.startsWith('absent')) expect(item.expected, item.id).toEqual([]);
      else expect(item.expected.length, item.id).toBeGreaterThan(0);
    }
    const scores = (kind: string): number[] => set.cases.filter((item) => item.kind === kind).map((item) => item.expected[0]?.score ?? -1);
    expect(new Set(scores('exact-name'))).toEqual(new Set([1]));
    expect(new Set(scores('reordered-name'))).toEqual(new Set([0.95]));
    expect(new Set(scores('exact-identifier'))).toEqual(new Set([1]));
    for (const score of scores('edited-name')) expect(score).toBeGreaterThanOrEqual(0.8);
  });
});
