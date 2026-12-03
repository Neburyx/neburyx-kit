import { describe, expect, it, vi } from 'vitest';
import { judgeSentences, judgeInput, parseJudged, type CheckedText, type JudgeInput, type Judged } from './index.ts';
import { removalNoteOf } from './removal-note.ts';

const TEXT: CheckedText = {
  text: 'n1: Crate Q (id q1)\nn2: Crate R (id r2)',
  keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
  lines: new Map([['n1', 'Crate Q (id q1)'], ['n2', 'Crate R (id r2)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};

describe('the shared reply checks on a text built without the summary', () => {
  it('keeps a sentence that cites a key the text holds', () => {
    expect(judgeSentences([{ text: 'Crate Q is listed.', cites: ['n1'] }], TEXT).kept).toHaveLength(1);
  });

  it('removes a sentence that cites a key the text does not hold', () => {
    const judged = judgeSentences([{ text: 'Crate Q is listed.', cites: ['n9'] }], TEXT);
    expect(judged.kept).toEqual([]);
    expect(judged.removed).toBe(1);
  });

  it('removes a sentence with a number that is not on the cited lines', () => {
    expect(judgeSentences([{ text: 'Crate Q has 6482 slots.', cites: ['n1'] }], TEXT).kept).toEqual([]);
  });
});

describe('the check as a worker thread receives and returns it', () => {
  const sentences = [{ text: 'Crate Q is listed.', cites: ['n1'] }, { text: 'Crate Q has 6482 slots.', cites: ['n1'] }];

  it('gives the same result after the structured clone a worker thread applies', () => {
    const input: JudgeInput = { sentences, text: TEXT };
    const result = judgeInput(structuredClone(input));
    expect(parseJudged(structuredClone(result))).toEqual(judgeSentences(sentences, TEXT));
  });

  it('reads only the result of the check', () => {
    expect(parseJudged({ kept: [{ text: 'x', cites: ['n1'] }], removed: 0, rejected: [], keysStripped: 0, keysRemoved: 0, verdictFound: false })).toBeDefined();
    expect(parseJudged({ kept: 'x' })).toBeUndefined();
    expect(parseJudged({ kept: [{ text: 1 }], removed: 0, rejected: [], keysStripped: 0, keysRemoved: 0, verdictFound: false })).toBeUndefined();
  });
});

describe('a conclusion that is denied is no verdict, and no other word of the verdict list is excused', () => {
  const verdict = (text: string): boolean => judgeSentences([{ text, cites: ['n1'] }], TEXT).verdictFound;

  it.each([
    'No conclusion can be drawn about Crate Q.',
    'Crate Q cannot be concluded to mean anything.',
    'The elements do not support a conclusion.',
    'Nothing is a conclusion about Crate Q.',
    'Crate Q is listed without any conclusion.',
    'One cannot conclude more than what Crate Q shows.',
  ])('does not count %s', (text) => {
    expect(verdict(text)).toBe(false);
  });

  it.each([
    'Crate Q leads to the conclusion that it is a risk.',
    'We can conclude that Crate Q matters.',
    'Not only can we conclude it, the trend holds.',
    'Not only concluded, Crate Q is flagged.',
    'The elements, in short, give no hint at all, so the conclusion stands.',
    'There is no conclusion other than that Crate Q is responsible for it.',
    'One cannot conclude it is not fraud.',
    'No conclusion can be drawn, but this is fraud.',
  ])('still counts %s', (text) => {
    expect(verdict(text)).toBe(true);
  });
});

describe('the checks of a sentence that cites a meaning line', () => {
  const MEANING = 'm1: entity type Crate: "A crate holds up to 9 pieces."';
  const WITH_MEANING: CheckedText = {
    ...TEXT,
    keys: new Map([...TEXT.keys, ['m1', true]]),
    lines: new Map([...TEXT.lines, ['m1', MEANING]]),
    descriptionKeys: new Set(['m1']),
  };

  it('keeps a sentence that restates the meaning, the number in it included', () => {
    expect(judgeSentences([{ text: 'A crate holds up to 9 pieces.', cites: ['m1'] }], WITH_MEANING).kept).toHaveLength(1);
  });

  it('removes a sentence that names what the meaning does not hold', () => {
    expect(judgeSentences([{ text: 'A crate holds Xylo pieces.', cites: ['m1'] }], WITH_MEANING).kept).toEqual([]);
  });

  it('holds a number about an element to the element lines, not to the meaning', () => {
    expect(judgeSentences([{ text: 'Crate Q holds 9 pieces.', cites: ['n1', 'm1'] }], WITH_MEANING).kept).toEqual([]);
  });

  it('rejects a verdict word in a description and exempts only the type name', () => {
    const verdict: CheckedText = { ...WITH_MEANING, lines: new Map([...WITH_MEANING.lines, ['m1', 'm1: entity type Crate: "A crate that is proof of fraud."']]) };
    expect(judgeSentences([{ text: 'A crate that is proof of fraud.', cites: ['m1'] }], verdict).verdictFound).toBe(true);
    const named: CheckedText = { ...WITH_MEANING, lines: new Map([...WITH_MEANING.lines, ['m1', 'm1: entity type Fraud Crate: "A box of pieces."']]) };
    expect(judgeSentences([{ text: 'A Fraud Crate.', cites: ['m1'] }], named).verdictFound).toBe(false);
  });
});

describe('the lines of the typology, cited by keys of their own', () => {
  const LINES: CheckedText = {
    text: 'n1: Crate Q (id q1)\nt1: Funnel: many feeders pour water into one basin.',
    keys: new Map<string, unknown>([['n1', 'entity'], ['t1', true], ['s1', true]]),
    lines: new Map([['n1', 'Crate Q (id q1)'], ['t1', 't1: Funnel: many feeders pour water into one basin.'], ['s1', 's1: read of typology: 1 line']]),
    inexactCounts: [],
    unknownCountKeys: new Set(),
    readKeys: new Set(['s1', 't1']),
  };

  it('takes a key in brackets out of the shown text, as it does for an element', () => {
    const judged = judgeSentences([{ text: 'A funnel is many feeders pouring water into one basin (t1).', cites: ['t1'] }], LINES);
    expect(judged.kept).toEqual([{ text: 'A funnel is many feeders pouring water into one basin.', cites: ['t1'] }]);
    expect(judged.keysStripped).toBe(1);
  });

  it('removes a sentence that writes the key where a name stands', () => {
    const judged = judgeSentences([{ text: 't1 describes many feeders pouring water into one basin.', cites: ['t1'] }], LINES);
    expect(judged.kept).toEqual([]);
    expect(judged.keysRemoved).toBe(1);
  });

  it('checks a sentence that cites only typology lines for names against those lines, so it cannot name an element it does not cite', () => {
    expect(judgeSentences([{ text: 'A funnel is many feeders pouring water into one basin.', cites: ['t1'] }], LINES).kept).toHaveLength(1);
    expect(judgeSentences([{ text: 'Crate Q is a funnel.', cites: ['t1'] }], LINES).kept).toEqual([]);
    expect(judgeSentences([{ text: 'Crate Q is a funnel.', cites: ['t1', 'n1'] }], LINES).kept).toHaveLength(1);
  });
});


describe('the comparison check: the larger is named only from lines that show what is compared', () => {
  const LINES = new Map([
    ['r1', 'r1: parcel: Parcel P-1 | mass: 3150; route: "rail"'],
    ['r2', 'r2: parcel: Parcel P-2 | mass: 3800; route: "sea"'],
    ['r3', 'r3: parcel: Parcel P-3 | logged: "2027-03-14"; route: "rail"'],
    ['r4', 'r4: consignee: Consignee D-1 | band: "bulk"'],
    ['r5', 'r5: ROUTED: Parcel P-1 → Parcel P-2 | stored | mass: 12'],
    ['r6', 'r6: ROUTED: Parcel P-2 → Parcel P-3 | stored'],
    ['s1', 's1: read of byCrate: 3 shown · exact'],
    ['s2', 's2: read of byBarn: 1 shown · exact'],
  ]);
  const LINES_TEXT: CheckedText = {
    text: [...LINES.values()].join('\n'),
    keys: new Map<string, unknown>([...LINES.keys()].map((key) => [key, true])),
    lines: LINES,
    elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r3', 'entity parcel'], ['r4', 'entity consignee'], ['r5', 'relationship ROUTED'], ['r6', 'relationship ROUTED']]),
    propertyKeys: new Map([['r1', ['mass', 'route']], ['r2', ['mass', 'route']], ['r3', ['logged', 'route']], ['r4', ['band']], ['r5', ['mass']], ['r6', []]]),
    readElements: new Map([['s1', ['r1', 'r2', 'r3', 'r5', 'r6']], ['s2', ['r4']]]),
    rankedValues: new Map([
      ['r1', [{ key: 'mass', dataClass: 'number', value: '3150' }, { key: 'logged', dataClass: 'date' }]],
      ['r2', [{ key: 'mass', dataClass: 'number', value: '3800' }]],
      ['r3', [{ key: 'logged', dataClass: 'date', value: '2027-03-14' }]],
      ['r5', [{ key: 'mass', dataClass: 'number', value: '12' }]],
    ]),
    elementNames: new Map([['r1', ['Parcel P-1']], ['r2', ['Parcel P-2']], ['r3', ['Parcel P-3']], ['r4', ['Consignee D-1']], ['r5', ['Parcel P-1 → Parcel P-2']], ['r6', []]]),
    inexactCounts: [],
    unknownCountKeys: new Set(),
    readKeys: new Set(['s1', 's2']),
  };
  const kept = (text: string, cites: string[], over: Partial<CheckedText> = {}): boolean => judgeSentences([{ text, cites }], { ...LINES_TEXT, ...over }).kept.length === 1;
  const reasonOf = (text: string, cites: string[], over: Partial<CheckedText> = {}): unknown => judgeSentences([{ text, cites }], { ...LINES_TEXT, ...over }).rejected;

  it('reads the mass of a ranking and the ends of a range in the digits of any script as it reads ASCII digits, and removes a ranking whose mass is written in words it cannot read', () => {
    // the figures of the pinned rows: the parcels hold 4200 and 5000
    const lines0 = new Map([...LINES_TEXT.lines].map(([key, line]) => [key, line.replace('3150', '4200').replace('3800', '5000')] as const));
    const rankedBig = new Map([['r1', [{ key: 'mass', dataClass: 'number', value: '4200' }]], ['r2', [{ key: 'mass', dataClass: 'number', value: '5000' }]]]);
    const two = { lines: lines0, text: [...lines0.values()].join('\n'), rankedValues: rankedBig, elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r4', 'entity consignee']]) };
    const ranked = (mass: string): boolean => kept(`Parcel P-2 has the largest mass, ${mass}.`, ['r1', 'r2'], two);
    expect(ranked('5000')).toBe(true);
    for (const mass of ['٥٠٠٠', '５０００']) expect(ranked(mass)).toBe(true);
    for (const mass of ['4200', '٤٢٠٠', '４２００', 'four thousand two hundred', 'five thousand']) expect(ranked(mass)).toBe(false);
    // a mass of the smallest values written in words, a scale on an end of a range, and an end in digits outside the first plane
    const lines = new Map([...lines0].map(([key, line]) => [key, line.replace('4200', '3').replace('5000', '7')] as const));
    const small = { ...two, lines, text: [...lines.values()].join('\n'), rankedValues: new Map([['r1', [{ key: 'mass', dataClass: 'number', value: '3' }]], ['r2', [{ key: 'mass', dataClass: 'number', value: '7' }]]]) };
    expect(kept('Parcel P-2 has the largest mass, 7.', ['r1', 'r2'], small)).toBe(true);
    for (const mass of ['3', 'three', 'nine']) expect(kept(`Parcel P-2 has the largest mass, ${mass}.`, ['r1', 'r2'], small)).toBe(false);
    expect(kept('Parcel P-1 has the smallest mass, nine.', ['r1', 'r2'], small)).toBe(false);
    // a wrong mass in words after a dash, parentheses or a hedge word
    for (const tail of ['— nine', '(nine)', ', about nine', ', around nine', ', exactly nine', ', namely nine', ', which is nine', ', standing at nine', ', nine of them', ', more than nine', ', at least nine', ', just over nine', ', a full nine', ', by two']) expect(kept(`Parcel P-2 has the largest mass ${tail}.`.replace('mass ,', 'mass,'), ['r1', 'r2'], small)).toBe(false);
    expect(kept('Parcel P-2 has the largest mass, 𝟓𝟎𝟎𝟎.', ['r1', 'r2'], two)).toBe(false);
    // words that are no mass: of the two, one of two, the other one
    for (const text of ['Parcel P-2 has the largest mass of the two.', 'Parcel P-2 has the largest mass of the two parcels.', 'Parcel P-2 has the largest mass, one of two cited.', 'Parcel P-2 has the largest mass, ahead of the other one.']) expect(kept(text, ['r1', 'r2'], two)).toBe(true);
    // a mass of digits outside the first plane that reads as the top value in part: 𝟕𝟓 is 75, and r1 holds 75 elsewhere
    const part = { ...two, lines: new Map([...small.lines].map(([key, line]) => [key, key === 'r1' ? `${line} | count: 75` : line] as const)), rankedValues: small.rankedValues };
    expect(kept('Parcel P-2 has the largest mass, 𝟕𝟓.', ['r1', 'r2'], part)).toBe(false);
    for (const text of ['The mass ranges between 5 thousand and 4.2 thousand.', 'The mass ranges between 𝟓𝟎𝟎𝟎 and 𝟒𝟐𝟎𝟎.', 'The mass ranges from 𝟓𝟎𝟎𝟎 to 𝟒𝟐𝟎𝟎.', 'The mass ranges between three and nine.']) expect(kept(text, ['r1', 'r2'], two)).toBe(false);
    expect(kept('The mass ranges between 4.2 thousand and 5 thousand.', ['r1', 'r2'], two)).toBe(true);
    // a scale that goes on with a smaller one is one number: 4 thousand 2 hundred is 4200
    expect(kept('The mass ranges from 4 thousand 2 hundred to 5 thousand.', ['r1', 'r2'], two)).toBe(true);
    expect(kept('The mass ranges between 5 thousand and 4 thousand 2 hundred.', ['r1', 'r2'], two)).toBe(false);
    for (const [ascii, other] of [['between 5000 and 4200', 'between ٥٠٠٠ and ٤٢٠٠'], ['between 4200 and 4200', 'between ٤٢٠٠ and ٤٢٠٠']]) {
      const verdictOf = (text: string): unknown => (reasonOf(`The mass ranges ${text}.`, ['r1', 'r2'], two) as { reason: string }[]).map((each) => each.reason);
      expect(verdictOf(other)).toEqual(verdictOf(ascii));
    }
  });

  it('keeps the larger of two parcels that both hold an amount, with its amount', () => {
    expect(kept('Parcel P-2 is the larger, with a mass of 3800.', ['r1', 'r2'])).toBe(true);
  });

  it('removes the larger of two parcels of which one has no amount, though the other line holds a date: the keys are compared, not the numbers', () => {
    expect(kept('Parcel P-1 is the larger, with a mass of 3150.', ['r1', 'r3'])).toBe(false);
    expect(kept('Parcel P-1 has a mass of 3150.', ['r1', 'r3'])).toBe(true);
  });

  it('removes a comparison that holds no number of its own, when the lines it cites differ', () => {
    expect(kept('Parcel P-2 is the larger.', ['r2', 'r3'])).toBe(false);
  });

  it('still removes a comparison in a table row, where the numbers of words are not read', () => {
    const row = { text: 'Parcel P-1 is the larger', cites: ['r1', 'r3'] };
    expect(judgeSentences([row], LINES_TEXT, { tableRows: true }).kept).toEqual([]);
    expect(judgeSentences([row], LINES_TEXT, { tableRows: true }).rejected).toEqual([{ text: row.text, reason: 'comparison' }]);
  });

  it('removes a ranking that cites one parcel while the text holds others it does not cite, and the line of a read does not excuse it', () => {
    expect(kept('Parcel P-2 has the largest mass, 3800.', ['r2'])).toBe(false);
    expect(kept('Parcel P-2 has the largest mass, 3800.', ['r2', 's1'])).toBe(false);
  });

  it('removes a ranking over parcels one of which holds no value of the property, and keeps it over those that all hold one', () => {
    expect(kept('Parcel P-2 has the largest mass, 3800.', ['r1', 'r2', 'r3'])).toBe(false);
    const two = { elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r4', 'entity consignee']]) };
    expect(kept('Parcel P-2 has the largest mass, 3800.', ['r1', 'r2'], two)).toBe(true);
    expect(kept('Parcel P-1 has the largest mass, 3150.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-2 has the smallest mass, 3800.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-1 has the smallest mass, 3150.', ['r1', 'r2'], two)).toBe(true);
    expect(kept('The largest mass, 3800.', ['r1', 'r2'], two)).toBe(true);
    expect(kept('The largest mass, 3150.', ['r1', 'r2'], two)).toBe(false);
  });

  it('removes a ranking that is tied, negated, conflicting, over more than was read, or of something that is no property', () => {
    const two = { elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r4', 'entity consignee']]) };
    const tied = { ...two, rankedValues: new Map([...(LINES_TEXT.rankedValues ?? [])]).set('r1', [{ key: 'mass', dataClass: 'number', value: '3800.0' }].map((entry) => ({ ...entry, value: '3800' }))) };
    expect(kept('Parcel P-2 has the largest mass, 3800.', ['r1', 'r2'], tied)).toBe(false);
    expect(kept('The largest mass, 3800.', ['r1', 'r2'], tied)).toBe(false);
    expect(kept('Parcel P-1 does not have the largest mass.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-2 has the largest mass, 3800, and the smallest mass, 3150.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-2 has the largest mass, 3800, overall.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-2 is the largest.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-2 has the most consignees.', ['r1', 'r2'], two)).toBe(false);
    expect(kept('Parcel P-2 has the largest route.', ['r1', 'r2'], two)).toBe(false);
  });

  it('keeps most as a quantifier, and a ranking word inside a name, and a statement that the elements do not show', () => {
    expect(kept('Most of the elements are listed.', ['r1', 'r4'])).toBe(true);
    expect(reasonOf('Parcel P-2 has a mass of at most 3800.', ['r2'])).toEqual([]);
    expect(kept('The elements do not show which parcel has the largest mass.', ['r4', 's1'])).toBe(true);
  });

  it('builds a pattern only for the names a sentence can hold, not one for every element of a text of thousands', () => {
    const keys = Array.from({ length: 3000 }, (_, index) => `n${index + 10}`);
    const lines = new Map([...keys.map((key) => [key, `${key}: Cell Vok${key.slice(1)}`] as const), ['s1', 's1: read of lookup: 3000 shown · exact'] as const]);
    const many: CheckedText = {
      text: [...lines.values()].join('\n'),
      keys: new Map([...lines.keys()].map((key) => [key, true])),
      lines,
      inexactCounts: [],
      unknownCountKeys: new Set(),
      elementTypes: new Map(keys.map((key) => [key, 'entity parcel'])),
      elementNames: new Map(keys.map((key) => [key, [`Cell Vok${key.slice(1)}`]])),
      elementEnds: new Map(keys.map((key) => [key, [['parcel', key]]])),
      readKeys: new Set(['s1']),
      readElements: new Map([['s1', keys]]),
      rankedValues: new Map(keys.map((key, index) => [key, [{ key: 'load', dataClass: 'number', value: String(index) }]])),
    };
    const Native = RegExp;
    let built = 0;
    const counting = vi.spyOn(globalThis, 'RegExp').mockImplementation(function (pattern: string | RegExp, flags?: string) {
      built += 1;
      return new Native(pattern, flags);
    } as unknown as typeof RegExp);
    try {
      for (const text of ['Cell Vok10 and Cell Vok11 are shown.', 'CELL VOK10 and cell vok11 are shown, après.', 'I cannot identify the largest of the parcels.']) {
        built = 0;
        expect(judgeSentences([{ text, cites: text.startsWith('I cannot') ? ['s1'] : ['n10', 'n11'] }], many).rejected.map((each) => each.reason)).toEqual(text.startsWith('CELL') ? ['name'] : []);
        expect(built).toBeLessThan(200);
      }
    } finally {
      counting.mockRestore();
    }
  });

  it('counts the same element once whether its title or its id is written, and refuses a ranking when two cited elements share a name', () => {
    const two = { elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r4', 'entity consignee']]), elementNames: new Map([['r1', ['Same']], ['r2', ['Same']], ['r4', ['Consignee D-1']]]) };
    expect(kept('Same has the largest mass, 3800.', ['r1', 'r2'], two)).toBe(false);
  });

  it('does not take the mass of a count for the requested value', () => {
    const two = { elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r4', 'entity consignee']]) };
    expect(reasonOf('Parcel P-2 has the largest mass, 3800, of the 2 parcels listed.', ['r1', 'r2'], two)).toEqual([]);
  });

  it('treats an element of another type as context, though the text holds others of that type that it does not cite', () => {
    const lines = new Map(LINES).set('r7', 'r7: consignee: Consignee Dunmore | band: "bulk"').set('r8', 'r8: crate: Crate Quill | phase: "sealed"');
    const more = {
      lines,
      keys: new Map<string, unknown>([...lines.keys()].map((key) => [key, true])),
      text: [...lines.values()].join('\n'),
      elementTypes: new Map([['r1', 'entity parcel'], ['r2', 'entity parcel'], ['r4', 'entity consignee'], ['r7', 'entity consignee'], ['r8', 'entity crate']]),
      propertyKeys: new Map(LINES_TEXT.propertyKeys).set('r7', ['band']).set('r8', ['phase']),
      elementNames: new Map([...(LINES_TEXT.elementNames ?? []), ['r8', ['Crate Quill']], ['r7', ['Consignee Dunmore']]]),
    };
    expect(reasonOf('Parcel P-2 has the largest mass, 3800, and Crate Quill sent it.', ['r1', 'r2', 'r8'], more)).toEqual([]);
    expect(kept('Parcel P-2 is larger than Parcel P-1, both sent by Crate Quill.', ['r1', 'r2', 'r8'], more)).toBe(true);
  });

  it('holds a comparative to the rule of old and a ranking of relationships to the new one', () => {
    expect(kept('The first routing is the larger, with a mass of 12.', ['r5', 'r6'])).toBe(false);
  });

  it('reads the properties of a line from what it was written from, so a title that imitates a property cannot change it', () => {
    const lines = new Map(LINES).set('r3', 'r3: parcel: Parcel P-3 | mass: 9999; route: "x" | logged: "2027-03-14"');
    expect(kept('Parcel P-1 is the larger, with a mass of 3150.', ['r1', 'r3'], { lines })).toBe(false);
  });
});

describe('an amount in a sentence is the amount a cited line holds, as written', () => {
  const entity = { kind: 'entity', ref: { sourceId: 'trial', entityType: 'parcel', stableId: 'P-1' } };
  const text: CheckedText = {
    text: 'r1: parcel: Parcel P-1 | mass: 2380.4\nr2: parcel: Parcel P-2 | mass: 3150',
    keys: new Map<string, unknown>([['r1', entity], ['r2', { ...entity, ref: { ...entity.ref, stableId: 'P-2' } }]]),
    lines: new Map([['r1', 'r1: parcel: Parcel P-1 | mass: 2380.4'], ['r2', 'r2: parcel: Parcel P-2 | mass: 3150']]),
    inexactCounts: [],
    unknownCountKeys: new Set(),
  };
  const kept = (sentence: string, cites: string[]): boolean => judgeSentences([{ text: sentence, cites }], text).kept.length === 1;

  it('keeps the amount written as the line writes it, with a thousands comma, or with a currency sign', () => {
    expect(kept('Parcel P-1 has a mass of 2380.4.', ['r1'])).toBe(true);
    expect(kept('Parcel P-1 has a mass of 2,380.4.', ['r1'])).toBe(true);
    expect(kept('Parcel P-1 has a mass of $2,380.4.', ['r1'])).toBe(true);
  });

  it('removes an amount written with a digit the line does not hold', () => {
    expect(kept('Parcel P-1 has a mass of 2,380.40.', ['r1'])).toBe(false);
  });

  it('removes a planted amount beside a real one, and a sum or total of amounts, because no cited line holds the number', () => {
    expect(kept('Parcel P-1 has a mass of 2380.4 and Parcel P-2 has a mass of 3200.', ['r1', 'r2'])).toBe(false);
    expect(kept('Parcel P-1 and Parcel P-2 total a mass of 5480.4.', ['r1', 'r2'])).toBe(false);
    expect(kept('Parcel P-1 and Parcel P-2 total a mass of 5480.4 in all.', ['r1', 'r2'])).toBe(false);
    expect(kept('Parcel P-1 has a mass of 2380.4 and Parcel P-2 has a mass of 3150.', ['r1', 'r2'])).toBe(true);
  });
});

describe('a key of a property written with a capital inside', () => {
  const line = 'n1 | "parcel" | title: "Parcel P-1" | id: "P-1" | loadedTotal: 14.67';
  const text: CheckedText = { text: line, keys: new Map<string, unknown>([['n1', true]]), lines: new Map([['n1', line]]), inexactCounts: [], unknownCountKeys: new Set() };
  const kept = (sentence: string): boolean => judgeSentences([{ text: sentence, cites: ['n1'] }], text).kept.length === 1;

  it('is a name the text sent gave, when the sentence writes it as the line does', () => {
    expect(kept('Parcel P-1 shows loadedTotal 14.67.')).toBe(true);
  });

  it('is not a name that was given when the text sent does not hold it, nor when only its capital part is written', () => {
    expect(kept('Parcel P-1 shows loadedKilo 14.67.')).toBe(false);
    expect(kept('Parcel P-1 shows a Kilo amount of 14.67.')).toBe(false);
  });
});

describe('the words of a domain come from the text and the instructions, not from the check', () => {
  const text: CheckedText = { text: 'n1 | "pylon" | title: "Fern K" | id: "w1"', keys: new Map([['n1', true]]), lines: new Map([['n1', 'n1 | "pylon" | title: "Fern K" | id: "w1"']]), inexactCounts: [], unknownCountKeys: new Set() };
  const said = (sentence: string, over: Partial<CheckedText> = {}): boolean => judgeSentences([{ text: sentence, cites: ['n1'] }], { ...text, ...over }).kept.length === 1;

  it('removes a capital word that the text sent does not hold, whatever the domain', () => {
    expect(said('Sudden drift shows on Fern K.')).toBe(false);
    expect(said('Spiral form shows on Fern K.')).toBe(false);
  });

  it('does not let the instructions make a relationship type that the text never gave known', () => {
    expect(said('Fern K is linked by HAULED_BY.', { knownWords: ['hauled_by', 'hauled', 'by'] })).toBe(false);
  });

  it('keeps it when the instructions the model was given use the word', () => {
    expect(said('Sudden drift shows on Fern K.', { knownWords: ['sudden', 'drift'] })).toBe(true);
    expect(said('Spiral form shows on Fern K.', { knownWords: ['spiral', 'form'] })).toBe(true);
  });
});

describe.each([
  ['tree', 'trees', 'shed', 'sheds', 'GROWN_IN', 'yieldTotal'],
  ['pallet', 'pallets', 'dock', 'docks', 'LOADED_AT', 'loadedWeight'],
])('requests that need the line that backs them, with the words of %s and %s', (one, many, other, others, link, property) => {
  const entity = (key: string, type: string, title: string): string => `${key} | "${type}" | title: "${title}" | id: "${key}x" | ${property}: 6`;
  const lines = new Map<string, string>([
    ['n1', entity('n1', one, 'Fern K')],
    ['n2', entity('n2', one, 'Fern L')],
    ['n3', entity('n3', one, 'Fern M')],
    ['n4', `n4 | "${other}" | title: "Keeper W" | id: "n4x"`],
    ['e1', `e1 | "${link}" | n1 -> n4`],
    ['s1', 's1: read of lookup: 18 matches shown · exact · no relationship listed'],
    ['c1', 'c1: view coverage: 5 entities shown · 0 relationships shown · ≥ 6 not yet retrieved (lower bound)'],
    ['c2', 'c2: view coverage: 5 entities shown · 1 relationship shown · ≥ 6 not yet retrieved (lower bound)'],
  ]);
  const held: CheckedText = {
    text: [...lines.values()].join('\n'),
    keys: new Map(['n1', 'n2', 'n3', 'n4', 'e1', 's1', 'c1', 'c2'].map((key) => [key, true])),
    lines,
    inexactCounts: [],
    unknownCountKeys: new Set(),
    elementTypes: new Map([['n1', `entity ${one}`], ['n2', `entity ${one}`], ['n3', `entity ${one}`], ['n4', `entity ${other}`], ['e1', `relationship ${link}`]]),
    propertyKeys: new Map([['n1', [property]], ['n2', [property]], ['n3', [property]], ['n4', ['otherProperty']], ['e1', []]]),
    rankedValues: new Map(['n1', 'n2', 'n3'].map((key) => [key, [{ key: property, dataClass: 'number', value: '6' }]])),
    elementValues: new Map(['n1', 'n2', 'n3'].map((key) => [key, [{ key: property, text: '6', masked: false }]])),
    readKeys: new Set(['s1', 'c1', 'c2']),
    readElements: new Map([['s1', ['n1', 'n2', 'n3']]]),
  };
  const judgedAs = (text: string, cites: string[]) => judgeSentences([{ text, cites }], held);
  const kept = (text: string, cites: string[]): boolean => judgedAs(text, cites).kept.length === 1;

  it.each([
    ['No relationship lines are in view.', ['n1'], false],
    ['No relationship lines are in view.', ['n1', 'c1'], true],
    ['No relationship lines are in view.', ['c2'], false],
    ['No relationship is listed.', ['s1'], true],
    ['No link is shown.', ['c1'], true],
  ])('accepts a sentence of absence only against a line that states it: %s %j', (text, cites, expected) => {
    expect(kept(text, cites)).toBe(expected);
  });

  it('removes a sentence that says something is not shown when it cites only an element, with the reason citation, and keeps it against a line of the server', () => {
    const text = `The elements do not show the receiving ${others}.`;
    expect(judgedAs(text, ['n1']).rejected).toEqual([{ text, reason: 'citation' }]);
    expect(kept(text, ['n1', 's1'])).toBe(true);
    expect(kept(text, ['n1', 'c1'])).toBe(true);
  });

  it('leaves a sentence with no absence alone', () => {
    expect(kept(`Fern K is a ${one}.`, ['n1'])).toBe(true);
    expect(kept(`Fern K is not large.`, ['n1'])).toBe(true);
  });

  it.each([
    [`All the ${many} are listed.`, ['n1', 'n2'], false],
    [`All the ${many} are listed.`, ['n1', 'n2', 'n3'], true],
    [`Each of the ${many} is listed.`, ['n1'], false],
    [`The ${many} on screen carry a value.`, ['n1', 'n2'], false],
    [`The ${many} on screen carry a value.`, ['n1', 'n2', 'n3'], true],
    [`Every ${one} is listed.`, ['n1', 'n2'], false],
    [`All the ${others} are listed.`, ['n4'], true],
    [`All the ${others} are listed.`, ['n1'], false],
  ])('says all of a set only when every element of it that was sent is cited: %s %j', (text, cites, expected) => {
    expect(kept(text, cites)).toBe(expected);
  });

  it('does not take a sentence that says some of a set for one that says all of it', () => {
    expect(kept(`Two of the ${many} are listed.`, ['n1', 'n2'])).toBe(true);
    expect(kept(`Fern K is one of the ${many}.`, ['n1'])).toBe(true);
  });

  describe('regressions of the review', () => {
    const extra = new Map<string, string>([
      ['n5', `n5 | "${one}" | title: "All ${many}" | id: "n5x"`],
      ['n6', `n6 | "${one}" | title: "No relationships shown" | id: "n6x"`],
    ]);
    const extended: CheckedText = {
      ...held,
      lines: new Map([...held.lines, ...extra]),
      text: [...held.lines.values(), ...extra.values()].join('\n'),
      keys: new Map([...held.keys, ['n5', true], ['n6', true]]),
      elementTypes: new Map([...(held.elementTypes ?? []), ['n5', `entity ${one}`], ['n6', `entity ${one}`]]),
      propertyKeys: new Map([...(held.propertyKeys ?? []), ['n5', []], ['n6', []]]),
    };
    const keptIn = (over: CheckedText, text: string, cites: string[]): boolean => judgeSentences([{ text, cites }], over).kept.length === 1;

    it('ties a negation to the presence it denies, and asks the line to state what is denied', () => {
      expect(kept('The view does not show any relationships.', ['c2'])).toBe(false);
      expect(kept('The view does not show any relationships.', ['c1'])).toBe(true);
      expect(kept('Fern K is not hidden; it is shown.', ['n1'])).toBe(true);
    });

    it('does not read a quoted title as a request', () => {
      expect(keptIn(extended, `The title is "All ${many}".`, ['n5'])).toBe(true);
      expect(keptIn(extended, 'The title is "No relationships shown".', ['n6'])).toBe(true);
    });

    it('checks every quantified group, nested ones and groups joined by and', () => {
      expect(kept(`Fern K is shown as the sender of the ${many} on screen.`, ['n1'])).toBe(false);
      expect(kept(`All the ${many} and every ${other} are listed.`, ['n1', 'n2', 'n3'])).toBe(false);
      expect(kept(`All the ${many} and every ${other} are listed.`, ['n1', 'n2', 'n3', 'n4'])).toBe(true);
    });

    it('takes the set a request speaks of: the elements a read listed, or those on screen', () => {
      expect(keptIn(extended, `The read lists all the ${many}.`, ['n1', 'n2', 'n3', 's1'])).toBe(true);
      const offScreen: CheckedText = { ...extended, keys: new Map([...extended.keys, ['r1', true]]), lines: new Map([...extended.lines, ['r1', `r1: ${one}: Fern Y`]]), elementTypes: new Map([...(extended.elementTypes ?? []), ['r1', `entity ${one}`]]) };
      expect(keptIn(offScreen, `The ${many} on screen carry a value.`, ['n1', 'n2', 'n3', 'n5', 'n6'])).toBe(true);
    });

    it('asks the line of the read for a description of a read, and only the members of that read back it', () => {
      expect(kept(`The read lists ${many}.`, ['n1'])).toBe(false);
      expect(kept(`The read lists ${many} and ${others}.`, ['n1', 'n4', 's1'])).toBe(false);
      expect(kept(`The read lists ${many}.`, ['s1'])).toBe(true);
    });

    it('refuses a kind the line of the read says it did not list, and a type or kind the read does not hold', () => {
      expect(kept(`The read lists ${many} and relationships.`, ['s1'])).toBe(false);
    });

    it('reads a property key alike in the sentence and in the lines, whatever its written form', () => {
      expect(kept('The read lists items with otherProperty values.', ['s1'])).toBe(false);
      expect(kept('The read lists items with other property values.', ['s1'])).toBe(false);
      expect(kept(`The read lists ${many} with ${property} values.`, ['n1', 's1'])).toBe(true);
    });

    it('ties a negation after a presence verb, a type that is in view and a negation that is not an absence', () => {
      expect(kept('The view shows no relationships.', ['c2'])).toBe(false);
      expect(kept('The view shows no relationships.', ['n1'])).toBe(false);
      expect(kept('The view shows no relationships.', ['c1'])).toBe(true);
      expect(kept(`No ${others} are shown.`, ['c1'])).toBe(false);
      expect(kept('Fern K is not hidden and is shown.', ['n1'])).toBe(true);
    });

    it('excludes only the negated assertion of a clause', () => {
      expect(kept(`The read lists ${others} without ${link.toLowerCase().replace('_', ' ')} links.`, ['s1'])).toBe(false);
      expect(kept(`The read lists ${many} without a title.`, ['n1', 's1'])).toBe(true);
    });

    it('takes a quantifier after the noun and a value stated for all of a set: the sentence of the hand test, cited in part, in full and with another value', () => {
      const many_ = `${many[0]?.toUpperCase() ?? ''}${many.slice(1)}`;
      const said = (value: string): string => `${many_} in view are each shown as stored at this crate, all with ${property} "${value}".`;
      expect(kept(said('6'), ['n1', 'n2'])).toBe(false);
      expect(kept(said('6'), ['n1', 'n2', 'n3'])).toBe(true);
      expect(kept(said('3'), ['n1', 'n2', 'n3'])).toBe(false);
      expect(kept(`The ${many} in view are all shown, with ${property} 6.`, ['n1'])).toBe(false);
      expect(kept(`${many_} are each listed.`, ['n1', 'n2'])).toBe(false);
      expect(kept(`${many_} are each listed.`, ['n1', 'n2', 'n3'])).toBe(true);
      expect(kept(`None of the ${many} is hidden.`, ['n1'])).toBe(false);
    });

    it('takes the other word orders of a quantifier, and not a quantifier that belongs to another noun, names after the noun, a number above twelve or a word that is no value', () => {
      const M = `${many[0]?.toUpperCase() ?? ''}${many.slice(1)}`;
      expect(kept(`In view, ${many} are all shown.`, ['n1', 'n2'])).toBe(false);
      expect(kept(`Here the ${many} are each shown.`, ['n1', 'n2'])).toBe(false);
      expect(kept(`${M} all carry ${property} "6".`, ['n1', 'n2'])).toBe(false);
      expect(kept(`${M} all carry ${property} "6".`, ['n1', 'n2', 'n3'])).toBe(true);
      expect(kept(`${M} Fern K and Fern L are all shown.`, ['n1', 'n2'])).toBe(true);
      expect(kept(`${M} Fern K and Fern L were sent from ${others} that are all owned by Keeper W.`, ['n1', 'n2', 'n4'])).toBe(true);
      expect(kept(`${M} in view all carry one ${property} and are shown.`, ['n1', 'n2', 'n3'])).toBe(true);
      expect(kept(`${M} in view are all shown, with ${property} of "6".`, ['n1', 'n2', 'n3'])).toBe(true);
    });

    it('does not take a bare plural subject in view for the whole set, and does not take a count above twelve for a universal request', () => {
      const M = `${many[0]?.toUpperCase() ?? ''}${many.slice(1)}`;
      expect(kept(`${M} in view include Fern K.`, ['n1'])).toBe(true);
      const ids = Array.from({ length: 28 }, (_, index) => `m${index + 1}`);
      const big = new Map(ids.map((id, index) => [id, `${id} | "${one}" | title: "Piece ${index + 1}" | id: "${id}x" | ${property}: 6`] as const));
      const crowd: CheckedText = { ...held, lines: big, text: [...big.values()].join('\n'), keys: new Map(ids.map((id) => [id, true])), elementTypes: new Map(ids.map((id) => [id, `entity ${one}`])), propertyKeys: new Map(ids.map((id) => [id, [property]])), readKeys: new Set(), readElements: new Map(), elementNames: new Map(ids.map((id, index) => [id, [`Piece ${index + 1}`, `${id}x`]])) };
      const part = ids.slice(0, 22);
      expect(judgeSentences([{ text: `Twenty-two ${many} are all shown.`, cites: part }], crowd).kept).toHaveLength(1);
      expect(judgeSentences([{ text: `Twenty-eight ${many} are all shown.`, cites: ids }], crowd).kept).toHaveLength(1);
      expect(judgeSentences([{ text: `${M} are all shown.`, cites: part }], crowd).kept).toHaveLength(0);
    });

    it('holds a stated unquoted value to the whole value on each line', () => {
      expect(kept(`${many} are all shown with ${property}: 6.`, ['n1', 'n2', 'n3'])).toBe(true);
      expect(kept(`${many} are all shown with ${property}: 66.`, ['n1', 'n2', 'n3'])).toBe(false);
    });

    it('does not take a count, a part of the set or a plain subject for a universal request', () => {
      expect(kept(`Two ${many} are in view.`, ['n1', 'n2'])).toBe(true);
      expect(kept(`${one[0]?.toUpperCase() ?? ''}${one.slice(1)} Fern K is in view, with ${property} 6.`, ['n1'])).toBe(true);
      expect(kept(`The ${many} share the ${property} 6.`, ['n1', 'n2'])).toBe(true);
    });

    it('quantifies the noun group the quantifier opens, not what follows the verb', () => {
      expect(kept(`Each ${one} uses ${others}.`, ['n1', 'n2', 'n3'])).toBe(true);
      expect(kept(`Each ${one} is listed.`, ['n1'])).toBe(false);
    });

    it('finds the subject of an absence on either side of the negation', () => {
      expect(kept('Relationships are not shown.', ['c2'])).toBe(false);
      expect(kept('Relationships are not shown.', ['c1'])).toBe(true);
    });

    it('resumes the check where a new positive assertion begins after a negated one', () => {
      expect(kept(`The read lists ${many} without titles and contains ${link.toLowerCase().replace('_', ' ')} links.`, ['n1', 's1'])).toBe(false);
      expect(kept(`The read lists ${many} without titles and also lists ${many}.`, ['n1', 's1'])).toBe(true);
      expect(kept(`The read lists ${many} without titles and it contains ${link.toLowerCase().replace('_', ' ')} links.`, ['n1', 's1'])).toBe(false);
      expect(kept(`The read lists ${many} without titles and the read also lists ${many}.`, ['n1', 's1'])).toBe(true);
      expect(kept(`The read lists ${many} without titles.`, ['n1', 's1'])).toBe(true);
    });

    it('carries a quantifier across the nouns it joins, and not across a verb', () => {
      expect(kept(`All ${many} and ${others} are listed.`, ['n1', 'n2', 'n3'])).toBe(false);
      expect(kept(`All ${many} and ${others} are listed.`, ['n1', 'n2', 'n3', 'n4'])).toBe(true);
      expect(kept(`Each ${one} uses ${others}.`, ['n1', 'n2', 'n3'])).toBe(true);
    });

    it('gives an on-screen group the whole view, whatever read a neighbouring assertion describes', () => {
      const readTwo: CheckedText = { ...held, readElements: new Map([['s1', ['n1', 'n2']]]) };
      expect(judgeSentences([{ text: `The ${many} on screen are listed and the read lists ${many}.`, cites: ['n1', 'n2', 's1'] }], readTwo).kept).toEqual([]);
      expect(judgeSentences([{ text: `The ${many} on screen are listed and the read lists ${many}.`, cites: ['n1', 'n2', 'n3', 's1'] }], readTwo).kept).toHaveLength(1);
    });

    it('takes the set of each quantified group by its own clause', () => {
      const readTwo: CheckedText = { ...held, readElements: new Map([['s1', ['n1', 'n2']]]) };
      expect(judgeSentences([{ text: `The ${many} on screen are listed; the read lists ${many}.`, cites: ['n1', 'n2', 's1'] }], readTwo).kept).toEqual([]);
    });

    it('does not throw for a type whose name holds the characters of a pattern, and keeps an ordinary sentence', () => {
      const odd: CheckedText = { ...held, elementTypes: new Map([...(held.elementTypes ?? []), ['n4', 'entity node(']]) };
      expect(judgeSentences([{ text: 'Fern K is listed.', cites: ['n1'] }], odd).kept).toHaveLength(1);
      expect(judgeSentences([{ text: 'No relationships are shown.', cites: ['c1'] }], odd).kept).toHaveLength(1);
      expect(judgeSentences([{ text: 'All node( are listed.', cites: ['n4'] }], odd).rejected).toEqual([]);
    });

    it('reads a camel case type as words, and asks every member of it', () => {
      const types: CheckedText = { ...held, elementTypes: new Map([['n1', `entity ${one}Group`], ['n2', `entity ${one}Group`], ['n3', `entity ${one}Group`], ['n4', `entity ${other}`], ['e1', `relationship ${link}`]]) };
      expect(judgeSentences([{ text: `All ${one} groups are listed.`, cites: ['n1'] }], types).kept).toEqual([]);
      expect(judgeSentences([{ text: `All ${one} groups are listed.`, cites: ['n1', 'n2', 'n3'] }], types).kept).toHaveLength(1);
    });

    it('asks no positive evidence for what a read is said not to hold', () => {
      expect(kept(`The read lists ${many} without ${link.toLowerCase().replace('_', ' ')} links.`, ['s1'])).toBe(true);
    });
  });

  it('removes a description of a read that goes beyond the read, and keeps one that restates it', () => {
    expect(kept(`The read lists ${many} with ${property.replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase()} values.`, ['s1'])).toBe(true);
    expect(kept(`The read lists ${many} and ${link.toLowerCase().replace('_', ' ')} links, but no sender is shown.`, ['n1', 's1'])).toBe(false);
    expect(judgedAs(`The read lists ${many} and ${link.toLowerCase().replace('_', ' ')} links, but no sender is shown.`, ['n1', 's1']).rejected[0]?.reason).toBe('citation');
  });
});

describe('a count of the cited elements', () => {
  const line = (key: string, type: string, title: string): string => `${key} | "${type}" | title: "${title}" | id: "${key}x"`;
  const counted: CheckedText = {
    text: ['n1', 'n2', 'n3'].map((key, index) => line(key, 'Parcel', `Fern ${'KLM'[index]}`)).concat(line('n4', 'Crate', 'Keeper W'), 'e1 | "STORED_AT" | n1 -> n4', 'e2 | "STORED_AT" | n2 -> n4').join('\n'),
    keys: new Map(['n1', 'n2', 'n3', 'n4', 'e1', 'e2', 's1'].map((key) => [key, true])),
    lines: new Map([['n1', line('n1', 'Parcel', 'Fern K')], ['n2', line('n2', 'Parcel', 'Fern L')], ['n3', line('n3', 'Parcel', 'Fern M')], ['n4', line('n4', 'Crate', 'Keeper W')], ['e1', 'e1 | "STORED_AT" | n1 -> n4'], ['e2', 'e2 | "STORED_AT" | n2 -> n4'], ['s1', 's1: a read']]),
    inexactCounts: [],
    unknownCountKeys: new Set(),
    elementTypes: new Map([['n1', 'entity Parcel'], ['n2', 'entity Parcel'], ['n3', 'entity Parcel'], ['n4', 'entity Crate'], ['e1', 'relationship STORED_AT'], ['e2', 'relationship STORED_AT'], ['s1', 'entity Parcel']]),
    readKeys: new Set(['s1']),
  };
  const judged = (text: string, cites: string[], assembled: CheckedText = counted) => judgeSentences([{ text, cites }], assembled);

  it('shows a count that equals the number of cited elements of the named type', () => {
    expect(judged('3 parcels are listed.', ['n1', 'n2', 'n3']).kept).toHaveLength(1);
  });

  it('shows a count of relationships written with the name of their type, and the singular', () => {
    expect(judged('2 stored at relationships end at Keeper W.', ['e1', 'e2', 'n4']).kept).toHaveLength(1);
    expect(judged('1 parcel is listed.', ['n1']).kept).toHaveLength(1);
  });

  describe('a count written in words', () => {
    const ids = Array.from({ length: 22 }, (_, index) => `PK-${String(index + 1).padStart(3, '0')}`);
    const parcelLine = (key: string, id: string): string => `${key} | "Parcel" | title: "${id}" | id: "${id}"`;
    const linkLine = (key: string, from: string): string => `${key} | "STORED_AT" | ${from} -> n23`;
    const wide: CheckedText = {
      text: [...ids.map((id, index) => parcelLine(`n${index + 1}`, id)), 'n23 | "Crate" | title: "HB-1" | id: "HB-1"', ...ids.map((_, index) => linkLine(`e${index + 1}`, `n${index + 1}`))].join('\n'),
      keys: new Map([...ids.map((_, index) => `n${index + 1}`), 'n23', ...ids.map((_, index) => `e${index + 1}`)].map((key) => [key, true])),
      lines: new Map([...ids.map((id, index) => [`n${index + 1}`, parcelLine(`n${index + 1}`, id)] as const), ['n23', 'n23 | "Crate" | title: "HB-1" | id: "HB-1"'], ...ids.map((_, index) => [`e${index + 1}`, linkLine(`e${index + 1}`, `n${index + 1}`)] as const)]),
      inexactCounts: [],
      unknownCountKeys: new Set(),
      elementTypes: new Map([...ids.map((_, index) => [`n${index + 1}`, 'entity Parcel'] as const), ['n23', 'entity Crate'], ...ids.map((_, index) => [`e${index + 1}`, 'relationship STORED_AT'] as const)]),
    };
    const cites = [...ids.map((_, index) => `n${index + 1}`), ...ids.map((_, index) => `e${index + 1}`)];
    const keptWide = (text: string, over: string[] = cites): boolean => judged(text, over, wide).kept.length === 1;

    it('shows a count in words that equals the cited elements of the type, with the ids and the type of the relationship in the sentence', () => {
      expect(keptWide('Twenty-two parcels, PK-001 through PK-022, are each linked to the crate by a STORED_AT relationship.')).toBe(true);
      expect(keptWide('There are twenty-two parcels in view.')).toBe(true);
      expect(keptWide('Twenty-two stored at relationships are in view.')).toBe(true);
    });

    it('removes a wrong count in words, in a capital and in lower case', () => {
      expect(keptWide('Twenty-three parcels, PK-001 through PK-022, are each linked to the crate by a STORED_AT relationship.')).toBe(false);
      expect(keptWide('There are twenty-one parcels in view.')).toBe(false);
      expect(keptWide('Nineteen parcels are in view.')).toBe(false);
    });

    it('reads the words up to ten as a count, and removes a wrong one, as it does the digits', () => {
      expect(keptWide('Three parcels are listed.', ['n1', 'n2', 'n3'])).toBe(true);
      expect(keptWide('Four parcels are listed.', ['n1', 'n2', 'n3'])).toBe(false);
      expect(keptWide('Five parcels are in view.', ['n1', 'n2', 'n3'])).toBe(false);
      expect(keptWide('One crate is in view.', ['n23'])).toBe(true);
      expect(keptWide('Two crates are in view.', ['n23'])).toBe(false);
    });

    it('does not read a small number word that opens no count', () => {
      expect(keptWide('One of the parcels is PK-001.', ['n1'])).toBe(true);
    });

    it('removes a count in words said of another population, as it removes the digits', () => {
      expect(keptWide('At least twenty-two parcels are in view.')).toBe(false);
      expect(keptWide('In total there are twenty-two parcels.')).toBe(false);
    });

    it('removes a count in words stated without the phrase of a count that is a lower bound, an estimate or not known, with the reason count', () => {
      const vouchers = (line: string, over: Partial<CheckedText>): CheckedText => ({ ...counted, lines: new Map([['p1', line]]), keys: new Map([['p1', true]]), elementTypes: new Map([['p1', 'entity Voucher']]), ...over });
      const lower = vouchers('p1 | "Voucher" | title: "P" | id: "p1x" | members: ≥ 22 (lower bound)', { inexactCounts: [{ phrase: '≥ 22 (lower bound)', value: '22' }] });
      const estimated = vouchers('p1 | "Voucher" | title: "P" | id: "p1x" | members: ~22 (estimated)', { inexactCounts: [{ phrase: '~22 (estimated)', value: '22' }] });
      const unknown = vouchers('p1 | "Voucher" | title: "P" | id: "p1x" | members: not known', { unknownCountKeys: new Set(['p1']) });
      for (const held of [lower, estimated, unknown]) {
        expect(judged('Twenty-two vouchers are listed.', ['p1'], held).kept).toEqual([]);
        expect(judged('Twenty-two vouchers are listed.', ['p1'], held).rejected).toEqual([{ text: 'Twenty-two vouchers are listed.', reason: 'count' }]);
      }
      expect(judged('There are ≥ 22 (lower bound) vouchers listed.', ['p1'], lower).kept).toHaveLength(1);
      expect(judged('There are ≥ 22 (lower bound) vouchers, twenty-two of them listed.', ['p1'], lower).kept).toEqual([]);
    });

    it('removes another number written in words that no cited line holds, though the count of the sentence stands', () => {
      expect(keptWide('Twenty-two parcels sum to eighty-eight.')).toBe(false);
      expect(keptWide('Twenty-two parcels represent eighty-eight percent.')).toBe(false);
      expect(keptWide('Twenty-two parcels have a fee of twenty-two.')).toBe(false);
      expect(keptWide('Twenty-two of them are in view.')).toBe(false);
    });

    it('keeps a quoted title that is written in number words, as a name, and removes one that was not sent', () => {
      const titled: CheckedText = { ...wide, text: `${wide.text}\nn27 | "Pylon" | title: "Twenty-two pylons" | id: "PYL-1"`, keys: new Map([...wide.keys, ['n27', true]]), lines: new Map([...wide.lines, ['n27', 'n27 | "Pylon" | title: "Twenty-two pylons" | id: "PYL-1"']]), elementTypes: new Map([...(wide.elementTypes ?? []), ['n27', 'entity Pylon']]) };
      expect(judged('"Twenty-two pylons" is listed.', ['n27'], titled).kept).toHaveLength(1);
      expect(judged('"Twenty-three pylons" is listed.', ['n27'], titled).kept).toEqual([]);
    });

    it('does not let a number word in the title of a cited element back a number of the sentence', () => {
      const titled: CheckedText = { ...wide, text: `${wide.text}\nn27 | "Outfit" | title: "Seven Lakes Ltd" | id: "OF-1"`, keys: new Map([...wide.keys, ['n27', true]]), lines: new Map([...wide.lines, ['n27', 'n27 | "Outfit" | title: "Seven Lakes Ltd" | id: "OF-1"']]), elementTypes: new Map([...(wide.elementTypes ?? []), ['n27', 'entity Outfit']]) };
      expect(judged('Seven Lakes Ltd received 7 deliveries.', ['n27'], titled).kept).toEqual([]);
    });

    it('keeps a number in words that a cited line holds, in a property value or in the meaning of a type, as it kept it before', () => {
      const labelled: CheckedText = { ...wide, text: `${wide.text}\nn27 | "Pylon" | title: "W" | id: "PYL-1" | label: "twenty-two"\nm1: a pylon is held for twenty-two days`, keys: new Map([...wide.keys, ['n27', true], ['m1', true]]), lines: new Map([...wide.lines, ['n27', 'n27 | "Pylon" | title: "W" | id: "PYL-1" | label: "twenty-two"'], ['m1', 'm1: a pylon is held for twenty-two days']]), elementTypes: new Map([...(wide.elementTypes ?? []), ['n27', 'entity Pylon']]), descriptionKeys: new Set(['m1']) };
      expect(judged('The label is twenty-two.', ['n27'], labelled).kept).toHaveLength(1);
      expect(judged('A pylon is held for twenty-two days.', ['m1'], labelled).kept).toHaveLength(1);
      expect(judged('The label is twenty-six.', ['n27'], labelled).kept).toEqual([]);
    });

    it('does not read a number word that opens no count as one, and does not excuse it in a table row', () => {
      expect(keptWide('One of the parcels is PK-001.', ['n1'])).toBe(true);
      expect(judgeSentences([{ text: 'Twenty-two parcels', cites }], wide, { tableRows: true }).kept).toEqual([]);
    });

    it('counts a number in words of a kind', () => {
      expect(keptWide('Twenty-two relationships are in view.', cites.filter((key) => key.startsWith('e')))).toBe(true);
      expect(keptWide('Twenty-three relationships are in view.', cites.filter((key) => key.startsWith('e')))).toBe(false);
    });
  });

  describe('a count that leaves out the elements of the type named apart from it', () => {
    const keys = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
    const titles = ['BX-7001', 'BX-7002', 'BX-7003', 'BX-7004', 'BX-7005', 'BX-7100'];
    const crateLines = keys.map((key, index) => `${key} | "crate" | title: "${titles[index]}" | id: "${titles[index]}"`);
    const apart: CheckedText = {
      text: crateLines.join('\n'),
      keys: new Map(keys.map((key) => [key, true])),
      lines: new Map(keys.map((key, index) => [key, crateLines[index] ?? ''])),
      inexactCounts: [],
      unknownCountKeys: new Set(),
      elementTypes: new Map(keys.map((key) => [key, 'entity crate'])),
    };
    const verdict = (text: string, cited = keys): boolean => judgeSentences([{ text, cites: cited }], apart).kept.length === 1;

    it.each([
      ['5 crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
      ['Five crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
      ['The crate BX-7100 received from five crates, BX-7001 to BX-7005.'],
      ['Six crates, BX-7001, BX-7002, BX-7003, BX-7004, BX-7005 and BX-7100, are listed.'],
    ])('keeps the count when the one named apart is left out: %s', (text) => {
      expect(verdict(text)).toBe(true);
    });

    it.each([
      ['Four crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
      ['4 crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
      ['Seven crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
    ])('removes a count that is neither the cited elements nor the cited elements less those named apart, the same for digits and words: %s', (text) => {
      expect(verdict(text)).toBe(false);
    });

    it.each([
      ['BX-7001 to BX-7005, five crates, delivered to the crate BX-7100.', true],
      ['BX-7001 to BX-7005, 5 crates, delivered to the crate BX-7100.', true],
      ['BX-7001 to BX-7005, three crates, delivered to the crate BX-7100.', false],
      ['Five crates (BX-7001 to BX-7005) delivered to the crate BX-7100.', true],
      ['Three crates (BX-7001 to BX-7005) delivered to the crate BX-7100.', false],
      ['5 crates (BX-7001, BX-7002, BX-7003, BX-7004 and BX-7005) delivered to the crate BX-7100.', true],
      ['4 crates (BX-7001, BX-7002, BX-7003, BX-7004 and BX-7005) delivered to the crate BX-7100.', false],
    ])('reads a list of names before the count or in parentheses as the count’s own: %s', (text, expected) => {
      expect(verdict(text)).toBe(expected);
    });

    it.each([
      ['There were deliveries from five crates to BX-7100.', true],
      ['There were deliveries from four crates to BX-7100.', false],
      ['There were vouchers from BX-7100 to five crates.', true],
      ['There were vouchers from BX-7100 to four crates.', false],
      ['Five crates and BX-7100 are listed.', true],
      ['Four crates and BX-7100 are listed.', false],
    ])('does not take a name joined to the count by to or and alone for part of it: %s', (text, expected) => {
      expect(verdict(text)).toBe(expected);
    });

    it('does not take a name that two cited elements share for a target apart: it names the group', () => {
      const shared: CheckedText = { ...apart, lines: new Map(keys.slice(0, 2).map((key) => [key, `${key} | "crate" | title: "Omar Lund" | id: "${key}x"`])), keys: new Map(keys.slice(0, 2).map((key) => [key, true])), text: keys.slice(0, 2).map((key) => `${key} | "crate" | title: "Omar Lund" | id: "${key}x"`).join('\n'), elementTypes: new Map(keys.slice(0, 2).map((key) => [key, 'entity crate'])) };
      const said = (text: string): boolean => judgeSentences([{ text, cites: keys.slice(0, 2) }], shared).kept.length === 1;
      expect(said('Omar Lund appears on two crates.')).toBe(true);
      expect(said('Omar Lund appears on three crates.')).toBe(false);
    });

    it('compares names as the same text whether they are written composed or decomposed', () => {
      const cafe = apart.lines.get('a6')?.replace('BX-7100', 'Zo\u00eb').replace('BX-7100', 'Zo\u00eb') ?? '';
      const accented: CheckedText = { ...apart, text: [...apart.lines.values()].slice(0, 5).concat(cafe).join('\n'), lines: new Map([...apart.lines, ['a6', cafe]]) };
      const said = (text: string): boolean => judgeSentences([{ text, cites: keys }], accented).kept.length === 1;
      expect(said('Five crates, BX-7001 to BX-7005, delivered to the crate Zoe\u0308.')).toBe(true);
      expect(said('Four crates, BX-7001 to BX-7005, delivered to the crate Zoe\u0308.')).toBe(false);
      expect(said('Five crates, BX-7001 to BX-7005, delivered to the crate Zo\u00eb.')).toBe(true);
    });

    it.each([
      ['6 crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
      ['Six crates, BX-7001 to BX-7005, delivered to the crate BX-7100.'],
    ])('keeps a count that equals all the cited elements of the type, since its number is what the sentence cites: %s', (text) => {
      expect(verdict(text)).toBe(true);
    });

    it('keeps four crates of a cycle that names one of them at both ends, as the number equals the four cited', () => {
      const four = keys.slice(0, 4);
      const cycle: CheckedText = { ...apart, text: crateLines.slice(0, 4).join('\n'), keys: new Map(four.map((key) => [key, true])), lines: new Map(four.map((key, index) => [key, crateLines[index] ?? ''])), elementTypes: new Map(four.map((key) => [key, 'entity crate'])) };
      const said = (text: string): boolean => judgeSentences([{ text, cites: four }], cycle).kept.length === 1;
      expect(said('Four crates circulate in a closed cycle from BX-7001 back to BX-7001.')).toBe(true);
      expect(said('Five crates circulate in a closed cycle from BX-7001 back to BX-7001.')).toBe(false);
      expect(said('Two crates circulate in a closed cycle from BX-7001 back to BX-7001.')).toBe(false);
    });

    it('keeps a count of the cited elements when none is named apart, and removes one that counts the one named apart too', () => {
      expect(verdict('Five crates are listed.', keys.slice(0, 5))).toBe(true);
      expect(verdict('Six crates are listed.', keys.slice(0, 5))).toBe(false);
    });
  });

  describe('the name of a type, whatever its length or its white space', () => {
    const longType = 'regional_seasonal_orchard_cooperative_with_extended_pruning_and_harvest_scheduling_duties';
    const longLines = ['n1', 'n2', 'n3'].map((key, index) => `${key} | "${longType}" | title: "Hub ${index + 1}" | id: "c${index + 1}"`);
    const long: CheckedText = {
      text: longLines.join('\n'),
      keys: new Map(['n1', 'n2', 'n3'].map((key) => [key, true])),
      lines: new Map(['n1', 'n2', 'n3'].map((key, index) => [key, longLines[index] ?? ''])),
      inexactCounts: [],
      unknownCountKeys: new Set(),
      elementTypes: new Map(['n1', 'n2', 'n3'].map((key) => [key, `entity ${longType}`])),
    };
    const name = longType.replaceAll('_', ' ');
    const said = (text: string): boolean => judgeSentences([{ text, cites: ['n1', 'n2', 'n3'] }], long).kept.length === 1;

    it('reads a type name of any length, in digits and in words, and removes a wrong count', () => {
      expect(name.length).toBeGreaterThan(80);
      expect(said(`3 ${name}s are listed.`)).toBe(true);
      expect(said(`Three ${name}s are listed.`)).toBe(true);
      expect(said(`Four ${name}s are listed.`)).toBe(false);
      expect(said(`4 ${name}s are listed.`)).toBe(false);
    });

    it('reads the name across more white space than one space', () => {
      expect(said(`Three   ${name.replaceAll(' ', '  ')}s are listed.`)).toBe(true);
      expect(said(`Four   ${name.replaceAll(' ', '  ')}s are listed.`)).toBe(false);
    });
  });

  describe('a count of a kind: entities, relationships or elements', () => {
    const mixed: CheckedText = { ...counted, elementTypes: new Map([...(counted.elementTypes ?? []), ['e2', 'relationship TENDS']]) };

    it('shows the number of cited relationships of every type, and of cited entities', () => {
      expect(judged('2 relationships are in view.', ['e1', 'e2'], mixed).kept).toHaveLength(1);
      expect(judged('4 entities are in view.', ['n1', 'n2', 'n3', 'n4'], mixed).kept).toHaveLength(1);
      expect(judged('1 entity is in view.', ['n4'], mixed).kept).toHaveLength(1);
    });

    it('shows the number of all cited elements as elements', () => {
      expect(judged('6 elements are in view.', ['n1', 'n2', 'n3', 'n4', 'e1', 'e2'], mixed).kept).toHaveLength(1);
    });

    it.each([
      ['3 relationships are in view.', ['e1', 'e2']],
      ['2 relationships are in view.', ['e1', 'n1']],
      ['5 entities are in view.', ['n1', 'n2', 'n3', 'n4']],
      ['7 elements are in view.', ['n1', 'n2', 'n3', 'n4', 'e1', 'e2']],
    ])('removes the wrong count: %s', (text, cites) => {
      expect(judged(text, cites, mixed).kept).toEqual([]);
    });

    it.each(['In total 2 relationships are in view.', 'At least 2 relationships are in view.', '2 relationships are not yet retrieved.'])('removes a kind count said of another population: %s', (text) => {
      expect(judged(text, ['e1', 'e2'], mixed).kept).toEqual([]);
    });

    it('does not take a longer word for the kind', () => {
      expect(judged('2 relationshipsx are in view.', ['e1', 'e2'], mixed).kept).toEqual([]);
    });
  });

  it.each([2, 4])('removes the count %i over three cited parcels, once', (wrong) => {
    const result = judged(`${wrong} parcels are listed.`, ['n1', 'n2', 'n3']);
    expect(result.kept).toEqual([]);
    expect(result.removed).toBe(1);
  });

  it('judges a number a cited line holds as before', () => {
    const held: CheckedText = { ...counted, lines: new Map([...counted.lines, ['n1', 'n1 | "Parcel" | title: "Fern K" | id: "n1x" | slots: 9']]) };
    expect(judged('Fern K has 9 slots.', ['n1'], held).kept).toHaveLength(1);
    expect(judged('Fern K has 10 slots.', ['n1'], held).kept).toEqual([]);
  });

  it('verifies no count when the text carries no element types', () => {
    const { elementTypes: _types, ...untyped } = counted;
    expect(judged('3 parcels are listed.', ['n1', 'n2', 'n3'], untyped).kept).toEqual([]);
  });

  it('does not count the line of a read or of a meaning as an element', () => {
    expect(judged('4 parcels are listed.', ['n1', 'n2', 'n3', 's1']).kept).toEqual([]);
    const meant: CheckedText = { ...counted, descriptionKeys: new Set(['n3']) };
    expect(judged('3 parcels are listed.', ['n1', 'n2', 'n3'], meant).kept).toEqual([]);
  });

  it('keeps the own-value rule of a table cell whatever the cited elements number', () => {
    const row = [{ text: '3 parcels', cites: ['n1', 'n2', 'n3'] }];
    expect(judgeSentences(row, counted, { tableRows: true }).kept).toEqual([]);
    expect(judgeInput({ sentences: row, text: counted, tableRows: true }).kept).toEqual([]);
    expect(judgeInput({ sentences: row, text: counted }).kept).toHaveLength(1);
  });

  it.each(['3 items are listed.', '3 crates are listed.', 'The 3 are listed.'])('does not verify a count that names no type or another type: %s', (text) => {
    expect(judged(text, ['n1', 'n2', 'n3']).kept).toEqual([]);
  });

  it.each([
    'In total there are 3 parcels.',
    'Altogether 3 parcels were read.',
    'The source holds 3 parcels.',
    '3 parcels are not yet retrieved.',
    '3 hidden parcels remain.',
    'At least 3 parcels are listed.',
    'About 3 parcels are listed.',
    'There are more than 3 parcels.',
  ])('does not let cited elements stand for another population: %s', (text) => {
    expect(judged(text, ['n1', 'n2', 'n3']).kept).toEqual([]);
  });

  it('leaves a source-wide sentence to the cited-line rule alone: a cited line that holds the number keeps it as before', () => {
    const held: CheckedText = { ...counted, lines: new Map([...counted.lines, ['n1', 'n1 | "Parcel" | title: "Fern K" | id: "n1x" | slots: 3']]) };
    expect(judged('In total there are 3 parcels.', ['n1', 'n2', 'n3'], held).kept).toHaveLength(1);
  });

  it.each(['3 parcels have a fee of 3.', '3 parcels represent 3%.', 'Of 3 parcels, 3 are listed twice.'])('judges each number of a sentence on its own, so a verified count does not support the same number elsewhere: %s', (text) => {
    expect(judged(text, ['n1', 'n2', 'n3']).kept).toEqual([]);
  });

  it.each(['3 parcels are not\tshown.', 'At\nleast 3 parcels are listed.', '3 parcels are in the\nsource.', '3 parcels are not  yet\nretrieved.'])('reads the words of another population across any whitespace: %s', (text) => {
    expect(judged(text, ['n1', 'n2', 'n3']).kept).toEqual([]);
  });

  it('keeps the identity of a type that differs by case or repeated whitespace, and reads its name as written in a sentence', () => {
    const odd: CheckedText = { ...counted, keys: new Map([...counted.keys, ['n5', true], ['n6', true]]), lines: new Map([...counted.lines, ['n5', 'n5 | "Pylon" | title: "Orb" | id: "e5x"'], ['n6', 'n6 | "pylon" | title: "Kite" | id: "z6x"']]), elementTypes: new Map([...(counted.elementTypes ?? []), ['n5', 'entity Pylon'], ['n6', 'entity pylon']]) };
    expect(judged('1 pylon is listed.', ['n5', 'n6'], odd).kept).toHaveLength(1);
    expect(judged('2 pylons are listed.', ['n5', 'n6'], odd).kept).toEqual([]);
    const spaced: CheckedText = { ...counted, keys: new Map([...counted.keys, ['n7', true], ['n8', true]]), lines: new Map([...counted.lines, ['n7', 'n7 | "cargo  handover" | title: "Lark" | id: "h7x"'], ['n8', 'n8 | "cargo  handover" | title: "Moth" | id: "t8x"']]), elementTypes: new Map([...(counted.elementTypes ?? []), ['n7', 'entity cargo  handover'], ['n8', 'entity cargo  handover']]) };
    expect(judged('2 cargo handovers are listed.', ['n7', 'n8'], spaced).kept).toHaveLength(1);
  });

  it('reads the name of a type across any whitespace after the number', () => {
    expect(judged('3\nparcels are listed.', ['n1', 'n2', 'n3']).kept).toHaveLength(1);
    expect(judged('2 stored\nat relationships end at Keeper W.', ['e1', 'e2', 'n4']).kept).toHaveLength(1);
  });

  it('keeps a wrong count that equals a property value in a cited line, as the cited-line rule always has (a known gap, pinned so that a tightening is a deliberate change)', () => {
    const held: CheckedText = { ...counted, lines: new Map([...counted.lines, ['n1', 'n1 | "Parcel" | title: "Fern K" | id: "n1x" | slots: 4']]) };
    expect(judged('4 parcels are listed.', ['n1', 'n2', 'n3'], held).kept).toHaveLength(1);
  });

  it('keeps a mass a cited line states with its label, and removes it without the label', () => {
    const stated: CheckedText = { ...counted, lines: new Map([...counted.lines, ['s1', 's1: read of parcels: ≥ 3 (lower bound)']]), inexactCounts: [{ phrase: '≥ 3 (lower bound)', value: '3' }] };
    expect(judged('The read found ≥ 3 (lower bound) parcels.', ['s1'], stated).kept).toHaveLength(1);
    expect(judged('The read found 3 parcels.', ['s1'], stated).kept).toEqual([]);
  });

  it('removes a count that equals the number of cited elements when the text gives that mass as a lower bound or an estimate', () => {
    const bounded: CheckedText = { ...counted, inexactCounts: [{ phrase: '~3 (estimated)', value: '3' }] };
    expect(judged('3 parcels are listed.', ['n1', 'n2', 'n3'], bounded).kept).toEqual([]);
  });

  it('removes a number about an element whose count is not known', () => {
    const unknown: CheckedText = { ...counted, unknownCountKeys: new Set(['n1']) };
    expect(judged('3 parcels are listed.', ['n1', 'n2', 'n3'], unknown).kept).toEqual([]);
  });

  it.each(['The 3 parcels sum to 42.', 'The 3 parcels are 75% of the source.', 'Fern K ranks 2 of 3 parcels.'])('removes a mass the check cannot verify: %s', (text) => {
    expect(judged(text, ['n1', 'n2', 'n3']).kept).toEqual([]);
  });
});

describe('the reason a sentence was removed', () => {
  const typed: CheckedText = { ...TEXT, elementTypes: new Map([['n1', 'entity Crate'], ['n2', 'entity Crate']]), unknownCountKeys: new Set(['n2']) };

  it.each([
    ['verdict', 'Crate Q is guilty.', ['n1']],
    ['key', 'n1 shipped goods to n2.', ['n1']],
    ['citation', 'Crate Q is listed.', ['n9']],
    ['number', 'Crate Q has 6482 slots.', ['n1']],
    ['count', 'Crate R has 5 slots.', ['n2']],
    ['comparison', 'Crate Q is the largest.', ['n1']],
    ['name', 'Crate Xu is listed.', ['n1']],
  ])('names %s as the reason, one for the one sentence removed', (reason, text, cites) => {
    const judged = judgeSentences([{ text, cites }], typed);
    expect(judged.kept).toEqual([]);
    expect(judged.rejected).toEqual([{ text, reason }]);
    expect(judged.rejected).toHaveLength(judged.removed);
  });

  it('names an estimated count stated without its label as a count', () => {
    const estimated: CheckedText = { ...typed, unknownCountKeys: new Set(), inexactCounts: [{ phrase: '~35 (estimated)', value: '35' }], lines: new Map([...TEXT.lines, ['n1', 'Crate Q members: ~35 (estimated)']]) };
    expect(judgeSentences([{ text: 'Crate Q has 35 members.', cites: ['n1'] }], estimated).rejected).toEqual([{ text: 'Crate Q has 35 members.', reason: 'count' }]);
  });

  it('keeps no reason for a sentence that is kept, and one reason for each removal among several', () => {
    const judged = judgeSentences([{ text: 'Crate Q is listed.', cites: ['n1'] }, { text: 'Crate Q has 6482 slots.', cites: ['n1'] }, { text: 'Crate R is guilty.', cites: ['n2'] }], typed);
    expect(judged.rejected.map((each) => each.reason)).toEqual(['number', 'verdict']);
    expect(judged.kept).toHaveLength(1);
  });

  it('survives the structured clone, and a result with a reason that is not one of the set is refused', () => {
    const input = { sentences: [{ text: 'Crate Q has 6482 slots.', cites: ['n1'] }], text: typed };
    expect(parseJudged(structuredClone(judgeInput(structuredClone(input))))).toEqual(judgeSentences(input.sentences, typed));
    expect(parseJudged({ kept: [], removed: 1, rejected: [{ text: 'x', reason: 'because' }], keysStripped: 0, keysRemoved: 0, verdictFound: false })).toBeUndefined();
    expect(parseJudged({ kept: [], removed: 1, rejected: [], keysStripped: 0, keysRemoved: 0, verdictFound: false })).toBeUndefined();
  });

  it('writes the note for the model from the submitted text and fixed words alone', () => {
    const note = removalNoteOf([{ text: 'Crate Xu has 77 slots.', reason: 'name' }, { text: 'Crate Q is guilty.', reason: 'verdict' }]);
    expect(note).toBe('Removed: "Crate Xu has 77 slots." (it holds a name, an identifier or a quoted text that the text sent does not hold).\nRemoved: "Crate Q is guilty." (it states a conclusion about guilt, intent or an offence; describe only what the elements show).');
    expect(removalNoteOf([])).toBe('');
    expect(removalNoteOf([{ text: '2 masss', reason: 'cell' }])).toContain('in a table the count of the cited elements does not stand for it');
    expect(removalNoteOf([{ text: 'Figure A', reason: 'row' }])).toContain('a line of a read, a meaning or a note');
  });
});
