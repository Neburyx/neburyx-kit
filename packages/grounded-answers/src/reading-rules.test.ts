import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText } from './index.ts';

/**
 * The rows of the reading rules for the numbers a sentence writes in words or with a scale, and for the ranking and range statements that rest on them: each sentence with the verdict it must get. `kept` is a kept sentence; any
 * other verdict is the reason the sentence is removed. A row that sits beside a row with the other verdict is a control that keeps what a rule must not take away.
 */
type Verdict = 'kept' | 'number' | 'count' | 'comparison' | 'citation';
interface Row {
  readonly text: string;
  readonly verdict: Verdict;
}

const verdictOf = (text: string, input: CheckedText, cites: readonly string[]): string => {
  const judged = judgeSentences([{ text, cites: [...cites] }], input);
  return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? '?');
};
const run = (rows: readonly Row[], input: CheckedText, cites: readonly string[]): void => {
  it.each(rows.map((row) => [row.text, row] as const))('%s', (_title, row) => {
    expect(verdictOf(row.text, input, cites)).toBe(row.verdict);
  });
};

/** Two parcels with a mass each (r1 is Parcel P-1, r2 is Parcel P-2), the mass ranked. */
const parcels = (first: string, second: string): CheckedText => {
  const values = [first, second];
  const keys = ['r1', 'r2'];
  const lines = new Map(keys.map((key, index) => [key, `${key}: parcel: Parcel P-${index + 1} | mass: ${values[index]}`] as const));
  return {
    text: [...lines.values()].join('\n'),
    keys: new Map(keys.map((key) => [key, true])),
    lines,
    elementTypes: new Map(keys.map((key) => [key, 'entity parcel'])),
    propertyKeys: new Map(keys.map((key) => [key, ['mass']])),
    rankedValues: new Map(keys.map((key, index) => [key, [{ key: 'mass', dataClass: 'number', value: values[index] ?? '' }]])),
    elementNames: new Map(keys.map((key, index) => [key, [`Parcel P-${index + 1}`]])),
    inexactCounts: [],
    unknownCountKeys: new Set(),
  };
};
/** One voucher whose line holds a members figure as written. */
const member = (members: string, over: Partial<CheckedText> = {}): CheckedText => {
  const line = `p1 | "Voucher" | title: "P" | id: "p1x" | members: ${members}`;
  return { text: line, keys: new Map([['p1', true]]), lines: new Map([['p1', line]]), inexactCounts: [], unknownCountKeys: new Set(), elementTypes: new Map([['p1', 'entity Voucher']]), ...over };
};
const BOTH = ['r1', 'r2'];

describe('a range with one end in words and the other in digits is checked at both ends', () => {
  run(
    [
      { text: 'The mass ranges between 3 and nine.', verdict: 'comparison' },
      { text: 'The mass ranges between 3 and seven.', verdict: 'kept' },
      { text: 'The mass ranges between 3 and 7.', verdict: 'kept' },
    ],
    parcels('3', '7'),
    BOTH,
  );
  run(
    [
      { text: 'The mass ranges between five thousand and 4200.', verdict: 'comparison' },
      { text: 'The mass ranges between 5000 and 4200.', verdict: 'comparison' },
    ],
    parcels('4200', '5000'),
    BOTH,
  );
});

describe('a ranked figure in words with a wrong value is removed; a share of a group or a noun phrase that is not the figure is not', () => {
  run(
    [
      { text: 'Parcel P-2 has nine, the largest mass.', verdict: 'comparison' },
      { text: 'Parcel P-2 has nine — the largest mass.', verdict: 'comparison' },
      { text: "Nine is Parcel P-2's largest mass.", verdict: 'comparison' },
      { text: 'Nine is easily the largest mass, at Parcel P-2.', verdict: 'comparison' },
      { text: 'Parcel P-2 has nine (the largest mass).', verdict: 'comparison' },
      { text: 'Nine is the largest mass, at Parcel P-2.', verdict: 'comparison' },
      { text: 'Across two reviews Parcel P-2 has nine, the largest mass.', verdict: 'comparison' },
      { text: 'With nine, Parcel P-2 has the largest mass.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, the nine.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, at the nine mark.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, all nine.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, another nine.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, nine of all.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, nine of a kind.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, seven.', verdict: 'comparison' },
      { text: 'Among the two, Parcel P-2 has the largest mass.', verdict: 'kept' },
      { text: 'Of the two parcels, Parcel P-2 has the largest mass.', verdict: 'kept' },
      { text: 'Parcel P-2 has the largest mass, one of two cited.', verdict: 'kept' },
      { text: 'Parcel P-2 has the largest mass, ahead of the other one.', verdict: 'kept' },
    ],
    parcels('3', '7'),
    BOTH,
  );
  run(
    [
      { text: 'Parcel P-2 has the largest mass, the four thousand two hundred.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, four thousand two hundred of the parcels.', verdict: 'comparison' },
      { text: 'Parcel P-2 has the largest mass, five thousand.', verdict: 'comparison' },
    ],
    parcels('4200', '5000'),
    BOTH,
  );
});

describe('nouns and idioms before a ranking are no figure', () => {
  const kept = (texts: readonly string[]): Row[] => texts.map((text) => ({ text, verdict: 'kept' }));
  // a figure that goes on to its ranking word through a clause of its own is not read
  run(kept(['Nine is, at Parcel P-2, the largest mass.', 'Nine is the mass that is largest, at Parcel P-2.']), parcels('3', '7'), BOTH);
  run(
    kept([
      'Two are cited: Parcel P-2 shows the largest mass.',
      'Two are cited - Parcel P-2 shows the largest mass.',
      'Two are cited, with Parcel P-2 showing the largest mass.',
      'Two are cited, of which Parcel P-2 shows the largest mass.',
      'Two were reviewed, then Parcel P-2 showed the largest mass.',
      'Three are listed here and Parcel P-2 holds the largest mass.',
      'Of the parcels, two are cited and Parcel P-2 shows the largest mass.',
      'The two are close, Parcel P-2 being the largest mass.',
      'Two were cited; Parcel P-2 has the largest mass.',
      'Two are cited, and Parcel P-2 has the largest mass.',
      'Three were reviewed, and Parcel P-2 has the largest mass.',
      'The two are cited; Parcel P-2 has the largest mass.',
      'For one, Parcel P-2 has the largest mass.',
      'As one, Parcel P-2 has the largest mass.',
      'Of two, Parcel P-2 has the largest mass.',
      'Among two, Parcel P-2 has the largest mass.',
      'Parcel P-2, one, has the largest mass.',
      'Parcel P-2, the one, has the largest mass.',
      'Only one, Parcel P-2, has the largest mass.',
    ]),
    parcels('3', '7'),
    BOTH,
  );
  run(kept(['There is a score.', 'There is a score, as shown.', 'The voucher has a score.', 'Each member was given a score.', 'The model gave it a score.', 'The voucher has a score, shown in the list.']), member('3'), ['p1']);
  run(kept(['Each voucher carries a score.']), member('not known', { unknownCountKeys: new Set(['p1']) }), ['p1']);
  run(kept(['The members figure is one and a quarter million.']), member('1250000'), ['p1']);
  run(kept(['The members figure is two and a quarter million.']), member('2250000'), ['p1']);
});

describe('a score of a rating and a score as a noun are no number', () => {
  run([{ text: 'The voucher has a score of 85.', verdict: 'kept' }, { text: 'A score is listed for 85 members.', verdict: 'kept' }], member('85'), ['p1']);
  run([{ text: 'The voucher has a score of 85.', verdict: 'number' }], member('86'), ['p1']);
});

describe('a line with a scaled figure states the scaled figure, not the bare one', () => {
  run([{ text: 'The members figure is 5.', verdict: 'number' }, { text: 'The members figure is 5 million.', verdict: 'kept' }, { text: 'The members figure is 5000000.', verdict: 'kept' }], member('5 million'), ['p1']);
  run([{ text: 'The members figure is 1.2.', verdict: 'number' }, { text: 'The members figure is 1.2 million.', verdict: 'kept' }], member('1.2 million'), ['p1']);
  run([{ text: 'The member 12 Thousand Club is listed.', verdict: 'kept' }], member('12 Thousand Club'), ['p1']);
});

describe('the bare value of an inexact count in straight double quotes is judged like the same value in curly quotes', () => {
  const lower = member('≥ 400 (lower bound)', { inexactCounts: [{ phrase: '≥ 400', value: '400' }] });
  run(
    [
      { text: 'There are "400" members.', verdict: 'count' },
      { text: 'The members figure is "400".', verdict: 'count' },
      { text: 'The members figure is “400”.', verdict: 'count' },
      { text: 'The members figure is ≥ 400.', verdict: 'kept' },
    ],
    lower,
    ['p1'],
  );
  // a quoted number that a cited line holds as a text value is that text, not the count
  run([{ text: 'The label is "400".', verdict: 'kept' }], member('≥ 400 (lower bound) | label: "400"', { inexactCounts: [{ phrase: '≥ 400', value: '400' }] }), ['p1']);
});

describe('a half million, a quarter million, a couple of hundred, a score and nil are read as numbers', () => {
  const unknown = member('not known', { unknownCountKeys: new Set(['p1']) });
  const rows = (verdict: Verdict): Row[] =>
    ['a half million', 'a quarter million', 'a couple of hundred', 'a couple hundred', 'a score', 'nil'].map((form) => ({ text: `The members figure is ${form}.`, verdict }));
  describe('under an unknown count', () => run(rows('count'), unknown, ['p1']));
  describe('on a line that holds 3', () => run(rows('number'), member('3'), ['p1']));
  describe('the forms already read are removed the same way', () =>
    run([{ text: 'The members figure is a few dozen.', verdict: 'count' }, { text: 'The members figure is several thousand.', verdict: 'count' }], unknown, ['p1']));
  describe('a half million, a quarter million and a score stated by a line are kept', () => {
    run([{ text: 'The members figure is a half million.', verdict: 'kept' }], member('500000'), ['p1']);
    run([{ text: 'The members figure is a quarter million.', verdict: 'kept' }], member('250000'), ['p1']);
    run([{ text: 'The members figure is a score.', verdict: 'kept' }], member('20'), ['p1']);
  });
});

describe('the quantifier forms of none are tested before the closed forms that make it zero', () => {
  run(
    [
      { text: 'None of the filters apply.', verdict: 'kept' },
      // `has none` is also the absence clause of the citation check: the number check no longer removes it, the citation check still does
      { text: 'The search has none of the filters.', verdict: 'citation' },
      { text: 'The search found none of the filters.', verdict: 'kept' },
      { text: 'There are none of the filters.', verdict: 'kept' },
      { text: 'There is none other than P.', verdict: 'kept' },
      { text: 'The search found none of them.', verdict: 'kept' },
      { text: 'The search found none of these.', verdict: 'kept' },
      // `none of the 5` names a set of 5, which the number check reads as any other figure: the line holds 5
      { text: 'The search found none of the 5.', verdict: 'kept' },
      { text: 'The search found none.', verdict: 'number' },
      { text: 'There are none.', verdict: 'number' },
      { text: 'None were found.', verdict: 'number' },
    ],
    member('5'),
    ['p1'],
  );
  // under an estimated zero, an exact zero stated of a set is a count the check cannot hold, whatever follows `none of`
  run(
    ['The search found none of the 5.', 'There were none of the five.', 'The search found none of the dozen filters.'].map((text) => ({ text, verdict: 'count' }) as const),
    member('~0 (estimated), 5 shown', { inexactCounts: [{ phrase: '~0', value: '0' }] }),
    ['p1'],
  );
  // under a count that is not known, `none of the filters` is zero in every form
  run(
    ['The search found none of the filters.', 'The search has none of the filters.'].map((text) => ({ text, verdict: 'count' }) as const),
    member('not known', { unknownCountKeys: new Set(['p1']) }),
    ['p1'],
  );
});

describe('a ranking reads a scale after digits as a range does, none is not a number, and a figure split into scales is one number', () => {
  run([{ text: 'Parcel P-2 has the largest mass, 5 thousand.', verdict: 'kept' }], parcels('4200', '5000'), BOTH);
  run([{ text: 'Parcel P-1 has the smallest mass, 4.2 thousand.', verdict: 'kept' }], parcels('4200', '5000'), BOTH);
  run([{ text: 'Parcel P-1 has the smallest mass, 4.3 thousand.', verdict: 'number' }], parcels('4200', '5000'), BOTH);
  // `none of these ...` states no zero when a number word follows (`twenty-five`, `the dozen`, `the hundred`), and the number it does state is the one a line holds
  const estimatedZero = (shown: string): CheckedText => member(`~0 (estimated), ${shown} shown`, { inexactCounts: [{ phrase: '~0', value: '0' }] });
  run([{ text: 'None of these twenty-five share a filter.', verdict: 'comparison' }], estimatedZero('25'), ['p1']);
  run([{ text: 'None of the dozen share a filter.', verdict: 'comparison' }], estimatedZero('12'), ['p1']);
  run([{ text: 'None of the hundred share a filter.', verdict: 'comparison' }], estimatedZero('100'), ['p1']);
  run([{ text: 'None of these three share a filter.', verdict: 'comparison' }], estimatedZero('7'), ['p1']);
  run([{ text: 'None of these twenty-five share a filter.', verdict: 'number' }], estimatedZero('7'), ['p1']);
  run([{ text: 'None of the filters share a name.', verdict: 'count' }], estimatedZero('7'), ['p1']);
  run([{ text: 'There are none.', verdict: 'kept' }], member('none'), ['p1']);
  run([{ text: '4 thousand 2 hundred and 5 members.', verdict: 'kept' }], member('4205'), ['p1']);
  run([{ text: '4 thousand 5 members.', verdict: 'kept' }], member('4005'), ['p1']);
  run([{ text: '4 thousand 5 members.', verdict: 'number' }], member('4205'), ['p1']);
});

describe('the cost of the ranking checks stays bounded on a long word before the ranking word', () => {
  it.each(['Nine is {w}, the largest mass.', 'Nine is {w} - the largest mass.', 'Parcel P-2 has nine {w} (the largest mass).'])('judges %s within a second', (template) => {
    const text = template.replace('{w}', 'a'.repeat(3800 - template.length));
    const started = performance.now();
    verdictOf(text, parcels('3', '7'), BOTH);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
