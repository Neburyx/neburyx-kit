import { describe, expect, it } from 'vitest';
import type { Matcher } from '../index.ts';
import { run } from '../../test-support/run.ts';
import { generateScreeningSet, matcherContractFailures } from './index.ts';

/** A sample matcher a fork might add: one name is the start of the other. */
const prefixMatcher: Matcher = {
  id: 'prefix',
  version: '1.0.0',
  kind: 'name',
  compare: (query, candidate) => (query.length >= 3 && query !== candidate && (candidate.startsWith(query) || query.startsWith(candidate)) ? { score: 0.9, reasons: [{ code: 'prefix' }] } : undefined),
};

const ok = (override: Partial<Matcher>): Matcher => ({ ...prefixMatcher, ...override });

describe('the matcher contract suite', () => {
  it('finds nothing wrong with a sample matcher over the contract, with its owner cases', () => {
    expect(matcherContractFailures(prefixMatcher, [
      { query: 'marvelo', candidate: 'marvelo quentrix', expect: 'match' },
      { query: 'marvelo', candidate: 'zandria', expect: 'no-match' },
    ])).toEqual([]);
  });

  it('finds nothing wrong with the shipped matchers', async () => {
    const shipped = await import('../index.ts');
    for (const matcher of shipped.DEFAULT_MATCHERS) expect(matcherContractFailures(matcher), matcher.id).toEqual([]);
  });

  it('lists an invalid id, version or kind', () => {
    expect(matcherContractFailures(ok({ id: '' }))).toEqual([{ code: 'invalid-matcher' }]);
    expect(matcherContractFailures(ok({ version: '' }))).toEqual([{ code: 'invalid-matcher' }]);
    expect(matcherContractFailures(ok({ kind: 'other' as never }))).toEqual([{ code: 'invalid-matcher' }]);
  });

  it('lists a score outside 0 to 1, with the probe it came from', () => {
    const failures = matcherContractFailures(ok({ compare: () => ({ score: 1.5, reasons: [{ code: 'x' }] }) }));
    expect(failures.every((failure) => failure.code === 'score-out-of-range')).toBe(true);
    expect(failures.length).toBeGreaterThan(0);
    expect(matcherContractFailures(ok({ compare: () => ({ score: Number.NaN, reasons: [{ code: 'x' }] }) }))[0]?.code).toBe('score-out-of-range');
  });

  it('lists a result with no reasons', () => {
    expect(matcherContractFailures(ok({ compare: () => ({ score: 0.9, reasons: [] }) }))[0]?.code).toBe('reasons-missing');
  });

  it('lists a matcher that gives a different result on a second call', () => {
    let calls = 0;
    const failures = matcherContractFailures(ok({ compare: () => ({ score: (calls += 1) % 2 === 0 ? 0.5 : 0.6, reasons: [{ code: 'x' }] }) }));
    expect(failures.some((failure) => failure.code === 'not-deterministic')).toBe(true);
  });

  it('lists a matcher that throws on an empty or a 256-character input', () => {
    const failures = matcherContractFailures(ok({ compare: (query) => { if (query === '' || query.length === 256) throw new Error('bad'); return undefined; } }));
    expect(failures).toEqual([{ code: 'threw', detail: 0 }, { code: 'threw', detail: 1 }, { code: 'threw', detail: 6 }, { code: 'threw', detail: 7 }]);
  });

  it('lists an owner case the matcher answers the other way, with its index', () => {
    const failures = matcherContractFailures(prefixMatcher, [
      { query: 'marvelo', candidate: 'marvelo quentrix', expect: 'no-match' },
      { query: 'marvelo', candidate: 'marvelo quentrix', expect: 'match' },
      { query: 'zz', candidate: 'zzz', expect: 'match' },
    ]);
    expect(failures).toEqual([{ code: 'case-disagrees', detail: 0 }, { code: 'case-disagrees', detail: 2 }]);
  });

  it('lets a matcher that passes the suite run in the engine beside the shipped ones', () => {
    const { list } = generateScreeningSet({ seed: 2, entries: 10, cases: 0 });
    const first = list.entries[0]?.names[0] ?? '';
    const prefix = first.slice(0, first.indexOf(' ') + 3).toLowerCase();
    const result = run([list], { names: [prefix] }, { matchers: [prefixMatcher], threshold: 0.9 });
    expect(result.matches[0]).toMatchObject({ entryId: list.entries[0]?.entryId, matcher: { id: 'prefix' }, score: 0.9 });
  });
});
