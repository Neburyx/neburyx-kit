import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CountLabel, ReadRecord } from '@neburyx-kit/contracts';
import { checkedTextOf, judgeSentences, type CheckedText, type HostElement, type HostEvidence, type Sentence } from './index.ts';

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../../../schemas/fixtures/sentence-citations/valid/read-lists-element.json', import.meta.url)), 'utf8')) as { reads: ReadRecord[] };
const [source, coverageSource] = fixture.reads;
if (source?.kind !== 'read' || coverageSource?.kind !== 'coverage') throw new Error('fixture');

const ref = { sourceId: 's1', entityType: 'widget', stableId: 'a1' };
const crate: HostElement = { key: 'n1', line: 'n1 | "widget" | title: "Alpha Crate" | id: "a1"', ref, type: 'widget', names: ['Alpha Crate', 'a1'], title: 'Alpha Crate' };
const note = { key: 's9', line: 's9: a note that listed n1', listed: [ref] };
const exact = (value: number): CountLabel => ({ quality: 'exact', value, scope: 'not-retrieved' });
const lower: CountLabel = { quality: 'lowerBound', value: 40, scope: 'not-retrieved' };
const estimated: CountLabel = { quality: 'estimated', value: 40, scope: 'not-retrieved' };
const unknown: CountLabel = { quality: 'unknown', scope: 'not-retrieved' };
const retrieved: CountLabel = { quality: 'exact', value: 3, scope: 'page' };
const coverage = (notRetrieved: CountLabel) => ({ scope: 'page', retrieved, notRetrieved, uncounted: 0 }) as const;

interface Row {
  readonly name: string;
  readonly label: CountLabel;
  readonly line: string;
  readonly phrases?: { readonly notRetrieved?: string; readonly notRetrievedOmitted?: true };
}
const ROWS: readonly Row[] = [
  { name: 'lowerBound 40', label: lower, line: 's1: 3 shown · ≥ 40 not yet retrieved', phrases: { notRetrieved: '≥ 40' } },
  { name: 'exact 5', label: exact(5), line: 's1: 3 shown · 5 not yet retrieved' },
  { name: 'exact 0', label: exact(0), line: 's1: 3 shown · 0 not yet retrieved' },
  { name: 'estimated 40', label: estimated, line: 's1: 3 shown · ~40 not yet retrieved', phrases: { notRetrieved: '~40' } },
  { name: 'unknown', label: unknown, line: 's1: 3 shown · not yet retrieved: unknown' },
];

const evidenceFor = (row: Row, extra: Partial<HostEvidence> = {}): HostEvidence => ({
  text: [crate.line, row.line].join('\n'),
  elements: [crate],
  reads: [{ record: { ...source, key: 's1', listed: [ref], coverage: coverage(row.label) }, line: row.line, ...(row.phrases === undefined ? {} : { phrases: row.phrases }) }],
  ...extra,
});
const checkedOf = (evidence: HostEvidence): CheckedText => {
  const result = checkedTextOf(evidence);
  if (!result.ok) throw new Error(JSON.stringify(result.failure));
  return result.value;
};
const verdict = (text: string, checked: CheckedText, cites: string[] = ['s1']): string => {
  const judged = judgeSentences([{ text, cites }], checked);
  return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? '?');
};

/** For each sentence, the rows (by name) against which the rule keeps it; every other row removes it. */
const KEPT: Readonly<Record<string, readonly string[]>> = {
  'Nothing remains.': ['exact 0'],
  'Two remain.': [],
  '5 remain.': ['exact 5'],
  '40 remain.': [],
  'At least 40 remain.': ['lowerBound 40'],
  'At least 39 remain.': ['lowerBound 40'],
  'At least 41 remain.': [],
  'About 40 remain.': ['estimated 40'],
  '≥ 40 remain.': ['lowerBound 40'],
  '~40 remain.': ['estimated 40'],
  '~ 40 remain.': ['estimated 40'],
  'At most 3 remain.': ['exact 0'],
  'At most 50 remain.': ['exact 5', 'exact 0'],
  'No more remain.': ['exact 0'],
  'Zero remain.': ['exact 0'],
  '0 remain.': ['exact 0'],
  'There are no further matches to retrieve.': ['exact 0'],
  'More than 40 remain.': [],
  'More than 39 remain.': ['lowerBound 40'],
  'No more than 3 remain.': ['exact 0'],
  '40 or more remain.': ['lowerBound 40'],
  'Roughly forty remain.': ['estimated 40'],
  'Five remain.': ['exact 5'],
  'There is nothing left to retrieve.': ['exact 0'],
  'Two matches remain.': [],
  'Five matches remain.': ['exact 5'],
  'No further matches are left.': ['exact 0'],
};

describe('a sentence that says what remains is kept only when the remainder it cites backs it', () => {
  for (const [sentence, keptAgainst] of Object.entries(KEPT)) {
    it(`${sentence}`, () => {
      for (const row of ROWS) expect(verdict(sentence, checkedOf(evidenceFor(row)))).toBe(keptAgainst.includes(row.name) ? 'kept' : 'count');
    });
  }

  it('leaves a sentence outside the closed forms to the existing checks, as before', () => {
    const outside = ['Nothing left the crate.', 'No further transfers were made.', 'Two widgets remain.'];
    const elsewhere = ['Over 40 remain.', 'Fewer than 40 remain.', 'Approximately 40 remain.', '> 40 remain.', 'It took 3 calls to retrieve them.', 'I need 2 more queries to retrieve them.', 'The 3 links remain valid.', '2 differences remain unexplained.', '5 remaining widgets were sent.', 'In 2023 deliveries remain pending.', 'No one remains.', 'Not one remains.', 'The “3 remain” note is curly.', 'The "3 remain" note is quoted.'];
    for (const sentence of elsewhere) {
      for (const row of ROWS) {
        const checked = checkedOf(evidenceFor(row));
        const { remainders: _none, ...direct } = checked;
        expect(verdict(sentence, checked)).toBe(verdict(sentence, direct));
      }
    }
    const before: Record<string, readonly string[]> = {
      'Nothing left the crate.': ['kept', 'kept', 'kept', 'kept', 'kept'],
      'No further transfers were made.': ['kept', 'kept', 'kept', 'kept', 'kept'],
      'Two widgets remain.': ['number', 'number', 'number', 'number', 'count'],
    };
    for (const sentence of outside) expect(ROWS.map((row) => verdict(sentence, checkedOf(evidenceFor(row))))).toEqual(before[sentence]);
  });
});

describe('the binding of a statement to the remainder it cites', () => {
  const [lowerRow, , exactZero, estimatedRow] = ROWS;
  if (lowerRow === undefined || exactZero === undefined || estimatedRow === undefined) throw new Error('rows');

  it('removes a statement that cites no remainder, and one whose only citations are unrelated', () => {
    const checked = checkedOf(evidenceFor(exactZero, { applicationReads: [note] }));
    expect(verdict('Nothing remains.', checked, ['n1'])).toBe('count');
    expect(verdict('Nothing remains.', checked, ['s9'])).toBe('count');
  });

  it('ignores an unrelated citation beside a read that backs the statement', () => {
    const checked = checkedOf(evidenceFor(exactZero, { applicationReads: [note] }));
    expect(verdict('Nothing remains.', checked, ['s1', 's9', 'n1'])).toBe('kept');
  });

  it('removes a statement when two relevant remainders conflict, and keeps it when both back it', () => {
    const second = { record: { ...source, key: 's2', listed: [ref], coverage: coverage(exact(5)) }, line: 's2: 3 shown · 5 not yet retrieved' };
    const first = evidenceFor(exactZero);
    const both = checkedOf({ ...first, text: `${first.text}\n${second.line}`, reads: [...(first.reads ?? []), second] });
    expect(verdict('Nothing remains.', both, ['s1', 's2'])).toBe('count');
    expect(verdict('At most 50 remain.', both, ['s1', 's2'])).toBe('kept');
  });

  it('lets an omitted remainder back nothing, while an exact zero backs an absence with or without a rendered phrase', () => {
    const omitted = checkedOf({ ...evidenceFor({ name: 'omitted', label: { quality: 'lowerBound', value: 0, scope: 'not-retrieved' }, line: 's1: 3 shown' }), reads: [{ record: { ...source, key: 's1', listed: [ref], coverage: coverage({ quality: 'lowerBound', value: 0, scope: 'not-retrieved' }) }, line: 's1: 3 shown', phrases: { notRetrievedOmitted: true } }] });
    expect(verdict('Nothing remains.', omitted)).toBe('count');
    expect(verdict('At most 3 remain.', omitted)).toBe('count');
    const silent = checkedOf(evidenceFor({ name: 'exact 0, no phrase', label: exact(0), line: 's1: 3 shown' }));
    expect(verdict('Nothing remains.', silent)).toBe('kept');
    expect(verdict('Nothing remains.', checkedOf(evidenceFor(exactZero)))).toBe('kept');
  });

  it('reads a statement backed by a coverage line, and refuses it when that line says otherwise', () => {
    const coverageLine = (notRetrieved: CountLabel): HostEvidence => {
      const first = evidenceFor(exactZero);
      const record = { ...coverageSource, key: 'c1', coverage: { scope: 'page', retrieved, notRetrieved, uncounted: 0 } } as ReadRecord;
      return { ...first, text: `${first.text}\nc1: coverage, page, 3 retrieved`, reads: [...(first.reads ?? []), { record, line: 'c1: coverage, page, 3 retrieved' }] };
    };
    expect(verdict('Nothing remains.', checkedOf(coverageLine(exact(0))), ['c1'])).toBe('kept');
    expect(verdict('Nothing remains.', checkedOf(coverageLine(exact(5))), ['c1'])).toBe('count');
    expect(verdict('Nothing remains.', checkedOf(coverageLine(exact(5))), ['s1', 'c1'])).toBe('count');
  });

  it('ignores a cited description, and removes a statement that cites only one', () => {
    const checked = checkedOf(evidenceFor(exactZero, { descriptions: [{ id: 'm1', key: 'm1', line: 'm1: widget type: "a crate of goods"' }] }));
    expect(verdict('Nothing remains.', checked, ['m1'])).toBe('count');
    expect(verdict('Nothing remains.', checked, ['s1', 'm1'])).toBe('kept');
  });

  it('does not run on the sentences of a table', () => {
    const checked = checkedOf(evidenceFor(exactZero));
    const sentence: Sentence = { text: 'At least 41 remain.', cites: ['s1'] };
    expect(judgeSentences([sentence], checked, { tableRows: true }).rejected[0]?.reason).toBe('number');
    expect(judgeSentences([sentence], checked).rejected[0]?.reason).toBe('count');
  });

  it('never reads a lower-bound or estimated zero as an exact zero, however it is rendered', () => {
    const rows: Row[] = [
      { name: 'lowerBound 0', label: { quality: 'lowerBound', value: 0, scope: 'not-retrieved' }, line: 's1: 3 shown · ≥ 0 not yet retrieved', phrases: { notRetrieved: '≥ 0' } },
      { name: 'estimated 0', label: { quality: 'estimated', value: 0, scope: 'not-retrieved' }, line: 's1: 3 shown · ~0 not yet retrieved', phrases: { notRetrieved: '~0' } },
    ];
    for (const row of rows) {
      const checked = checkedOf(evidenceFor(row));
      for (const text of ['Nothing remains.', '0 remain.', 'At most 3 remain.']) expect(verdict(text, checked)).toBe('count');
    }
  });

  it('gives a statement that also fails the citation check the reason citation, as the other checks do', () => {
    const checked = checkedOf(evidenceFor(exactZero));
    expect(verdict('Nothing remains.', checked, ['s1', 'zz'])).toBe('citation');
    expect(verdict('Nothing remains.', checked, [])).toBe('citation');
  });

  it('never takes a standalone count of the scope not-retrieved for a remainder', () => {
    const lineOnly: HostElement = { ...crate };
    const withCount = checkedOf({ text: `${lineOnly.line}\ne1`, elements: [lineOnly], typology: [{ key: 't1', line: 't1: not yet retrieved: 0' }], counts: [{ key: 't1', label: exact(0) }] });
    expect(verdict('Nothing remains.', withCount, ['t1'])).toBe('count');
  });

  it('keeps the other numbers of the sentence under the existing checks', () => {
    const checked = checkedOf(evidenceFor(lowerRow));
    expect(verdict('At least 40 remain.', checked)).toBe('kept');
    expect(verdict('At least 40 remain, and 777 were sent.', checked)).toBe('number');
    expect(verdict('At least 40 remain.', checkedOf(evidenceFor(lowerRow)), ['s1'])).toBe('kept');
  });

  it('does not run on a checked text built without remainders', () => {
    const { remainders: _remainders, ...direct } = checkedOf(evidenceFor(exactZero));
    expect(verdict('Nothing remains.', direct)).toBe('kept');
    const sentence: Sentence = { text: 'At least 41 remain.', cites: ['s1'] };
    expect(judgeSentences([sentence], direct).kept).toHaveLength(0);
  });
});
