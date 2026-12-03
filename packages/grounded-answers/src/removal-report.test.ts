import { describe, expect, it } from 'vitest';
import { judgeInput, judgeSentences, parseJudged, removalNoteOf, REMOVAL_REASONS, type CheckedText, type Judged, type RejectedSentence, type RemovalReason } from './index.ts';

const FIXED: Readonly<Record<RemovalReason, string>> = {
  verdict: 'it states a conclusion about guilt, intent or an offence; describe only what the elements show',
  key: 'it writes an element key in the sentence; keys belong in the list of citations only',
  citation: 'it cites nothing, or cites a key that was not sent, or says that something is absent or not shown, speaks of all of a set, or describes what a read returned, without citing the line or the elements that back it, or is too long to be checked (write shorter sentences, each with its own citations); or it says that something belongs to a named element (a possessive, or "of" the name) without citing a relationship that joins that element: cite a relationship that joins it',
  number: 'a number in it is not on the lines it cites and is not the count of the cited elements of the type it names',
  count: 'it states a number for a count that is not known, or an estimated or lower-bound count without its label as written',
  comparison: 'it compares elements that the lines it cites do not all show, or ranks them (the largest, the smallest, the top, the latest, the earliest, the most or the fewest) in a way that cannot be verified against the cited values: a tie, a value that is missing, masked or of another kind, an element that was not cited, or a property that is not named once; or it says that elements differ, are the same or share something that the cited elements do not show: cite every element compared and the relationships that join them, name the property or the connected element, when it says that they differ, that none have one in common or that only one is in common, limit that statement to what you have with the words "in view" or "among those read"; state a ranking or comparison without words for how large the gap is, and give the cited values instead; or leave the sentence out',
  name: 'it holds a name, an identifier or a quoted text that the text sent does not hold',
  label: 'a column label of the table is not a word of the text sent',
  cell: 'a number in a cell of the row is not on the lines the row cites; in a table the count of the cited elements does not stand for it',
  row: 'the row cites a line that is no element a read returned (a line of a read, a meaning or a note), which a row may not rest on',
};

const lineOf = (text: string, reason: RemovalReason): string => `Removed: ${JSON.stringify(text)} (${FIXED[reason]}).`;

describe('the note of removed sentences', () => {
  it('is an empty text for no removal', () => {
    expect(removalNoteOf([])).toBe('');
  });

  it.each(REMOVAL_REASONS.map((reason) => [reason] as const))('carries the fixed words of the reason %s, word for word, and nothing else', (reason) => {
    expect(removalNoteOf([{ text: 'Ledger A is listed.', reason }])).toBe(`Removed: "Ledger A is listed." (${FIXED[reason]}).`);
  });

  it('fixes the words of the host reasons label, cell and row exactly', () => {
    expect(removalNoteOf([{ text: 'x', reason: 'label' }])).toBe('Removed: "x" (a column label of the table is not a word of the text sent).');
    expect(removalNoteOf([{ text: 'x', reason: 'cell' }])).toBe('Removed: "x" (a number in a cell of the row is not on the lines the row cites; in a table the count of the cited elements does not stand for it).');
    expect(removalNoteOf([{ text: 'x', reason: 'row' }])).toBe('Removed: "x" (the row cites a line that is no element a read returned (a line of a read, a meaning or a note), which a row may not rest on).');
  });

  it('writes the submitted text as a JSON string: quotes, backslashes and line breaks are escaped, nothing is corrected', () => {
    const note = removalNoteOf([{ text: 'She said "go"\\now,\nthen left.', reason: 'name' }]);
    expect(note).toBe(`Removed: "She said \\"go\\"\\\\now,\\nthen left." (${FIXED.name}).`);
    expect(note.split('\n')).toHaveLength(1);
    expect(removalNoteOf([{ text: '  spaced   badly , ', reason: 'name' }])).toBe(`Removed: "  spaced   badly , " (${FIXED.name}).`);
  });

  it('keeps one line per removal, in order, joined by a line break with none at the end', () => {
    const rejected: RejectedSentence[] = [
      { text: 'First.', reason: 'number' },
      { text: 'Second.', reason: 'verdict' },
      { text: 'Third.', reason: 'number' },
    ];
    expect(removalNoteOf(rejected)).toBe([lineOf('First.', 'number'), lineOf('Second.', 'verdict'), lineOf('Third.', 'number')].join('\n'));
  });

  it('is made from a real judgement with each sentence once, in order, with its own words', () => {
    const text: CheckedText = {
      text: 'n1: Ledger A (id a1)',
      keys: new Map([['n1', 'entity']]),
      lines: new Map([['n1', 'Ledger A (id a1)']]),
      inexactCounts: [],
      unknownCountKeys: new Set(),
    };
    const sentences = [
      { text: 'Ledger A has 7311 rows.', cites: ['n1'] },
      { text: 'Ledger A is listed.', cites: ['n1'] },
      { text: 'Ledger A is guilty.', cites: ['n1'] },
      { text: 'Ledger Zed is listed.', cites: ['n1'] },
      { text: 'Ledger A is listed too.', cites: ['n9'] },
    ];
    const judged = judgeSentences(sentences, text);
    expect(judged.kept.map((each) => each.text)).toEqual(['Ledger A is listed.']);
    expect(removalNoteOf(judged.rejected)).toBe(
      [lineOf('Ledger A has 7311 rows.', 'number'), lineOf('Ledger A is guilty.', 'verdict'), lineOf('Ledger Zed is listed.', 'name'), lineOf('Ledger A is listed too.', 'citation')].join('\n'),
    );
  });
});

describe('the reading of the result a worker sent back', () => {
  const valid: Record<string, unknown> = { kept: [{ text: 'x', cites: ['n1'] }], removed: 1, rejected: [{ text: 'y', reason: 'name' }], keysStripped: 0, keysRemoved: 0, verdictFound: false };
  const without = (field: string): Record<string, unknown> => Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field));

  it('reads a well-formed result back equal, also after a structured clone', () => {
    const expected: Judged = { kept: [{ text: 'x', cites: ['n1'] }], removed: 1, rejected: [{ text: 'y', reason: 'name' }], keysStripped: 0, keysRemoved: 0, verdictFound: false };
    expect(parseJudged(valid)).toEqual(expected);
    expect(parseJudged(structuredClone(valid))).toEqual(expected);
  });

  it.each<[string, unknown]>([
    ['not a record: null', null],
    ['not a record: a string', 'kept'],
    ['not a record: a number', 3],
    ['not a record: a list', []],
    ['kept missing', without('kept')],
    ['kept not a list', { ...valid, kept: 'x' }],
    ['kept holding a non-record', { ...valid, kept: ['x'] }],
    ['a kept sentence whose text is not a string', { ...valid, kept: [{ text: 1, cites: ['n1'] }] }],
    ['a kept sentence with no cites', { ...valid, kept: [{ text: 'x' }] }],
    ['a kept sentence whose cites is not a list', { ...valid, kept: [{ text: 'x', cites: 'n1' }] }],
    ['a kept sentence whose cites holds a non-string', { ...valid, kept: [{ text: 'x', cites: ['n1', 2] }] }],
    ['removed missing', without('removed')],
    ['removed not a number', { ...valid, removed: '1' }],
    ['rejected missing', without('rejected')],
    ['rejected not a list', { ...valid, rejected: 'y' }],
    ['rejected shorter than removed', { ...valid, removed: 2 }],
    ['rejected longer than removed', { ...valid, removed: 0 }],
    ['a rejected entry that is not a record', { ...valid, rejected: ['y'] }],
    ['a rejected text that is not a string', { ...valid, rejected: [{ text: 5, reason: 'name' }] }],
    ['a rejected reason outside the ten', { ...valid, rejected: [{ text: 'y', reason: 'other' }] }],
    ['a rejected reason that is not a string', { ...valid, rejected: [{ text: 'y', reason: 7 }] }],
    ['a rejected entry with no reason', { ...valid, rejected: [{ text: 'y' }] }],
    ['keysStripped missing', without('keysStripped')],
    ['keysStripped not a number', { ...valid, keysStripped: '0' }],
    ['keysRemoved missing', without('keysRemoved')],
    ['keysRemoved not a number', { ...valid, keysRemoved: false }],
    ['verdictFound missing', without('verdictFound')],
    ['verdictFound not a boolean', { ...valid, verdictFound: 0 }],
  ])('returns undefined for %s', (_label, value) => {
    expect(parseJudged(value)).toBeUndefined();
  });

  it('accepts each of the ten reasons', () => {
    for (const reason of REMOVAL_REASONS) expect(parseJudged({ ...valid, rejected: [{ text: 'y', reason }] })?.rejected).toEqual([{ text: 'y', reason }]);
  });
});

describe('the one-argument judgement of a worker', () => {
  const TABLE: CheckedText = {
    text: 'n1: widget | title: "Widget A"\nn2: widget | title: "Widget B"',
    keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
    lines: new Map([['n1', 'n1: widget | title: "Widget A"'], ['n2', 'n2: widget | title: "Widget B"']]),
    inexactCounts: [],
    unknownCountKeys: new Set(),
    elementTypes: new Map([['n1', 'entity widget'], ['n2', 'entity widget']]),
  };
  const counted = { text: '2 widgets are listed.', cites: ['n1', 'n2'] };
  const written = { text: 'Widget A holds twenty-five crates.', cites: ['n1'] };

  it('equals the judgement over the same arguments and flag', () => {
    for (const tableRows of [undefined, false, true]) {
      const input = { sentences: [counted, written], text: TABLE, ...(tableRows === undefined ? {} : { tableRows }) };
      expect(judgeInput(input)).toEqual(judgeSentences(input.sentences, input.text, { tableRows: tableRows === true }));
    }
  });

  it('reads the count of the cited elements without the flag, and holds the number to a cited line with it', () => {
    expect(judgeInput({ sentences: [counted], text: TABLE }).kept).toEqual([counted]);
    expect(judgeInput({ sentences: [counted], text: TABLE, tableRows: true })).toMatchObject({ kept: [], rejected: [{ text: counted.text, reason: 'number' }] });
  });

  it('reads a cardinal in words without the flag, and none with it', () => {
    expect(judgeInput({ sentences: [written], text: TABLE }).rejected).toEqual([{ text: written.text, reason: 'number' }]);
    expect(judgeInput({ sentences: [written], text: TABLE, tableRows: true }).kept).toEqual([written]);
  });
});
