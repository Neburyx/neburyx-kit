import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText } from './index.ts';

/**
 * Behaviours of the reading rules that the engine shares with the product it was extracted from and that are known to be wrong or narrower than they should be. Each row records what the engine does today, so that the
 * change that corrects the rules in both engines flips the row on purpose. The package README lists each of them under its known limits.
 */
const verdictOf = (text: string, cites: readonly string[], over: CheckedText): string => {
  const judged = judgeSentences([{ text, cites: [...cites] }], over);
  return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? '?');
};

const PARCELS = new Map([
  ['r1', 'r1: parcel: Parcel P-1 | mass: 3'],
  ['r2', 'r2: parcel: Parcel P-2 | mass: 7'],
]);
const parcels = (lines: ReadonlyMap<string, string> = PARCELS, values: readonly [string, string] = ['3', '7']): CheckedText => ({
  text: [...lines.values()].join('\n'),
  keys: new Map([...lines.keys()].map((key) => [key, true])),
  lines,
  elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel']]),
  propertyKeys: new Map([['r1', ['mass']], ['r2', ['mass']]]),
  rankedValues: new Map([['r1', [{ key: 'mass', dataClass: 'number', value: values[0] }]], ['r2', [{ key: 'mass', dataClass: 'number', value: values[1] }]]]),
  elementNames: new Map([['r1', ['Parcel P-1']], ['r2', ['Parcel P-2']]]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
});
const BIG = parcels(new Map([['r1', 'r1: parcel: Parcel P-1 | mass: 4200'], ['r2', 'r2: parcel: Parcel P-2 | mass: 5000']]), ['4200', '5000']);

const line = (members: string): string => `p1 | "Voucher" | title: "P" | id: "p1x" | members: ${members}`;
const held = (members: string, over: Partial<CheckedText> = {}): CheckedText => ({
  text: line(members),
  keys: new Map([['p1', true]]),
  lines: new Map([['p1', line(members)]]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
  elementTypes: new Map([['p1', 'entity Voucher']]),
  ...over,
});
const unknown = held('not known', { unknownCountKeys: new Set(['p1']) });

describe('known limit: a range with one end in words is checked at its end in digits only', () => {
  it('keeps a range whose end in digits is right and whose end in words is wrong', () => {
    expect(verdictOf('The mass ranges between 3 and nine.', ['r1', 'r2'], parcels())).toBe('kept');
  });
  it('keeps a range with its ends reversed when one is written in words', () => {
    expect(verdictOf('The mass ranges between five thousand and 4200.', ['r1', 'r2'], BIG)).toBe('kept');
    expect(verdictOf('The mass ranges between 5000 and 4200.', ['r1', 'r2'], BIG)).toBe('comparison');
  });
});

describe('known limit: a ranked figure in words that is wrong is kept in some places', () => {
  it.each([
    'Parcel P-2 has nine, the largest mass.',
    'With nine, Parcel P-2 has the largest mass.',
    'Parcel P-2 has the largest mass, the nine.',
    'Parcel P-2 has the largest mass, at the nine mark.',
    'Parcel P-2 has the largest mass, all nine.',
    'Parcel P-2 has the largest mass, another nine.',
    'Parcel P-2 has the largest mass, nine of all.',
    'Parcel P-2 has the largest mass, nine of a kind.',
  ])('keeps %s', (text) => {
    expect(verdictOf(text, ['r1', 'r2'], parcels())).toBe('kept');
  });
  it.each(['Parcel P-2 has the largest mass, the four thousand two hundred.', 'Parcel P-2 has the largest mass, four thousand two hundred of the parcels.'])('keeps %s', (text) => {
    expect(verdictOf(text, ['r1', 'r2'], BIG)).toBe('kept');
  });
});

describe('known limit: a line that writes a figure with a scale also holds the figure alone', () => {
  it('keeps the figure alone', () => {
    expect(verdictOf('The members figure is 5.', ['p1'], held('5 million'))).toBe('kept');
    expect(verdictOf('The members figure is 1.2.', ['p1'], held('1.2 million'))).toBe('kept');
    expect(verdictOf('The members figure is 6.', ['p1'], held('5 million'))).toBe('number');
  });
});

describe('known limit: some common forms of a number are not read', () => {
  it.each(['a half million', 'a quarter million', 'a couple of hundred', 'a couple hundred', 'a score', 'nil'])('keeps %s under a count that is not known', (form) => {
    expect(verdictOf(`The members figure is ${form}.`, ['p1'], unknown)).toBe('kept');
    expect(verdictOf(`The members figure is ${form}.`, ['p1'], held('3'))).toBe('kept');
  });
  it('reads a few dozen and several thousand', () => {
    for (const form of ['a few dozen', 'several thousand']) expect(verdictOf(`The members figure is ${form}.`, ['p1'], unknown)).toBe('count');
  });
});

describe('known limit: a value of an inexact count in straight quotes is not checked against its label', () => {
  const lower = held('≥ 400 (lower bound)', { inexactCounts: [{ phrase: '≥ 400 (lower bound)', value: '400' }] });
  it('keeps the value in straight quotes and removes it in curly quotes', () => {
    expect(verdictOf('There are "400" members.', ['p1'], lower)).toBe('kept');
    expect(verdictOf('The members figure is "400".', ['p1'], lower)).toBe('kept');
    expect(verdictOf('The members figure is “400”.', ['p1'], lower)).toBe('count');
  });
});

describe('known limit: figures with scales in a ranking, a hyphenated tens word after none of, a joined scale, and the none of a line', () => {
  it('removes a ranking whose figure carries a scale after digits, and keeps the range that does', () => {
    expect(verdictOf('Parcel P-2 has the largest mass, 5 thousand.', ['r1', 'r2'], BIG)).toBe('comparison');
    expect(verdictOf('Parcel P-1 has the smallest mass, 4.2 thousand.', ['r1', 'r2'], BIG)).toBe('comparison');
    expect(verdictOf('The mass ranges between 4.2 thousand and 5 thousand.', ['r1', 'r2'], BIG)).toBe('kept');
  });
  it('reads none of a hyphenated tens word as zero where none of a units word is not', () => {
    const estimated = held('~0 (estimated)', { inexactCounts: [{ phrase: '~0 (estimated)', value: '0' }] });
    expect(verdictOf('None of these twenty-five share a filter.', ['p1'], estimated)).toBe('count');
    expect(verdictOf('None of these three share a filter.', ['p1'], estimated)).not.toBe('count');
  });
  it('reads a smaller scale that goes on after digits as a separate number', () => {
    expect(verdictOf('The members figure is 4 thousand 2 hundred and 5.', ['p1'], held('4205'))).toBe('number');
    expect(verdictOf('The members figure is 4 thousand 5.', ['p1'], held('4005'))).toBe('number');
  });
  it('does not read the none of a line as zero', () => {
    expect(verdictOf('There are none.', ['p1'], held('none'))).toBe('number');
  });
});

describe('known limit: a figure before lakh or crore is read as the figure alone', () => {
  it('keeps the figure where a line holds it and removes it under a count that is not known', () => {
    for (const form of ['1 lakh', '1 crore']) {
      expect(verdictOf(`The members figure is ${form}.`, ['p1'], held('1'))).toBe('kept');
      expect(verdictOf(`The members figure is ${form}.`, ['p1'], unknown)).toBe('count');
    }
  });
});

describe('known limit: the closed forms of none override its quantifier form', () => {
  it.each(['The voucher has none of the filters.', 'The search found none of the filters.', 'There are none of the filters.', 'There is none other than P.'])('removes %s under an exact count that is not zero', (text) => {
    expect(verdictOf(text, ['p1'], held('5'))).toBe('number');
  });
  it('keeps the quantifier form when none leads the sentence', () => {
    expect(verdictOf('None of the filters apply.', ['p1'], held('5'))).toBe('kept');
  });
});
