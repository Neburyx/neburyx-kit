import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CaseListError, defaultCases, generate, MAX_SEED, serializeFixtureSet } from './index.ts';
import { PINNED_SEEDS } from './testing/support.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

const PINNED_HASHES: Record<number, string> = {
  1: '4a7645ad7db936485417aa2889d3367ffeab6e701b756fbb1d5ba9bd65a28bb4',
  42: '15cdaa7b2b63748c1d44025e7f029468673c2b33bd386666623ad7a88758da2e',
  4294967295: '801e68a9d55f12263f74f35b2ecb6fe156eb8f2d0bceef111733fb03a0a2674a',
};

describe('a generated set', () => {
  it.each(PINNED_SEEDS)('is byte-identical for seed %i and equals the pinned hash', (seed) => {
    const first = serializeFixtureSet(generate(seed));
    expect(serializeFixtureSet(generate(seed))).toBe(first);
    expect(sha(first)).toBe(PINNED_HASHES[seed]);
  });

  it('differs between two different seeds', () => {
    expect(serializeFixtureSet(generate(1))).not.toBe(serializeFixtureSet(generate(42)));
    expect(serializeFixtureSet(generate(42))).not.toBe(serializeFixtureSet(generate(4294967295)));
  });

  it('holds fewer than 200 nodes in total for every pinned seed', () => {
    for (const seed of PINNED_SEEDS) expect(generate(seed).cases.reduce((total, entry) => total + entry.projection.nodes.length, 0)).toBeLessThan(200);
  });

  it('comes out in sorted case name order', () => {
    const names = generate(1).cases.map((entry) => entry.name);
    expect(names).toEqual([...names].sort());
    expect(names).toEqual(defaultCases.map((entry) => entry.name));
  });
});

describe('a seed outside 0 to 4294967295', () => {
  it.each([-1, 1.5, MAX_SEED + 1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53 - 1])('is refused with a RangeError naming it (%s)', (seed) => {
    expect(() => generate(seed)).toThrow(RangeError);
    expect(() => generate(seed)).toThrow(String(seed));
  });

  it('accepts both ends', () => {
    expect(generate(0).cases.length).toBeGreaterThan(0);
    expect(generate(MAX_SEED).cases.length).toBeGreaterThan(0);
  });
});

describe('the case list', () => {
  const base = generate(1).cases[0];
  if (base === undefined) throw new Error('no default case');
  const extra = { name: 'zz-extra', build: () => ({ summary: 'a further case', projection: base.projection, expected: base.expected }) };

  it('puts a further case in the order of the list given and leaves every other case unchanged', () => {
    const withExtra = generate(42, [...defaultCases, extra]);
    expect(withExtra.cases.map((entry) => entry.name)).toEqual([...defaultCases.map((entry) => entry.name), 'zz-extra']);
    expect(serializeFixtureSet(generate(42))).toBe(serializeFixtureSet(generate(42, defaultCases)));
    expect(JSON.stringify(withExtra.cases.slice(0, defaultCases.length))).toBe(JSON.stringify(generate(42).cases));
  });

  it('refuses a case with an empty name', () => {
    expect(() => generate(1, [{ ...extra, name: '' }])).toThrow(CaseListError);
    try {
      generate(1, [{ ...extra, name: '' }]);
    } catch (error) {
      expect(error instanceof CaseListError && error.code).toBe('empty-name');
    }
  });

  it('refuses a name already in the list', () => {
    try {
      generate(1, [...defaultCases, { ...extra, name: 'fields' }]);
      expect.unreachable();
    } catch (error) {
      expect(error instanceof CaseListError && error.code).toBe('duplicate-name');
    }
  });

  it('shares no state between calls: a call with its own list never changes the default set', () => {
    const before = serializeFixtureSet(generate(1));
    generate(1, [extra]);
    expect(serializeFixtureSet(generate(1))).toBe(before);
  });
});
