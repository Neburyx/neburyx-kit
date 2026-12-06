import { describe, expect, it } from 'vitest';
import { DEFAULT_SCOPE_WORDS, checkedTextOf, judgeInput, judgeSentences, type CheckedText, type CheckedTextOptions, type HostApplicationRead, type HostCount, type HostElement, type HostEvidence, type ReadPart } from './index.ts';

const SOURCE = 'src-1';

const widget = (key: string, id: string, score: string, stamp: string, extra: HostElement['properties'] = []): HostElement => {
  const ref = { sourceId: SOURCE, entityType: 'widget', stableId: id };
  return {
    key,
    line: `${key} | "widget" | title: "${id}" | score: ${score} | stamp: ${stamp}`,
    ref,
    type: 'widget',
    names: [id],
    title: id,
    values: [
      { key: 'score', text: score, masked: false, dataClass: 'number' },
      { key: 'stamp', text: stamp, masked: false, dataClass: 'date' },
    ],
    properties: [{ key: 'score', state: 'present', dataClass: 'number', text: score }, { key: 'stamp', state: 'present', dataClass: 'date', text: stamp }, ...extra],
  };
};

const ELEMENTS = [
  widget('n1', 'W-1', '0.12', '2026-01-03', [{ key: 'level', state: 'masked', dataClass: 'number' }]),
  widget('n2', 'W-2', '0.31', '2026-02-01', [{ key: 'level', state: 'present', dataClass: 'number', text: '7' }]),
  widget('n3', 'W-3', '0.2', '2026-01-15'),
  widget('n4', 'W-4', '0.2', '2026-01-20'),
];

const refOf = (element: HostElement): HostApplicationRead['listed'][number] => element.ref;

const LINES: readonly (HostApplicationRead & { readonly counts?: readonly Omit<HostCount, 'key'>[] })[] = [
  { key: 's1', line: 's1: loops: 1 finding · exact within the input · loops: 1 · exact within the input', listed: [], counts: [{ label: { quality: 'exact', value: 1, scope: 'input' } }] },
  { key: 's2', line: 's2: loops: ≥ 2 findings · partial · lower bound', listed: [], counts: [{ label: { quality: 'lowerBound', value: 2, scope: 'input' }, phrase: '≥ 2' }] },
  { key: 's3', line: 's3: widgets in the source: 3 · exact', listed: [], counts: [{ label: { quality: 'exact', value: 3, scope: 'source-total' } }] },
  { key: 's4', line: 's4: loops: 0 findings · exact within the input', listed: [], counts: [{ label: { quality: 'exact', value: 0, scope: 'input' } }] },
  {
    key: 's5',
    line: 's5: summary · spread: none found in the input · burst: not covered (deadline) · drift: partial',
    listed: [],
    parts: [{ name: 'spread', examined: 'full' }, { name: 'burst', examined: 'none' }, { name: 'drift', examined: 'partial' }],
  },
  { key: 's6', line: 's6: a read that listed W-1', listed: [refOf(ELEMENTS[0] as HostElement)] },
  { key: 's7', line: 's7: summary again · spread: not covered (cancelled)', listed: [], parts: [{ name: 'spread', examined: 'none' }] },
];

const evidence = (lines = LINES): HostEvidence => ({
  text: [...ELEMENTS.map((element) => element.line), ...lines.map((read) => read.line)].join('\n'),
  elements: ELEMENTS,
  applicationReads: lines.map(({ counts: _counts, ...read }) => read),
  counts: lines.flatMap((read) => (read.counts ?? []).map((count) => ({ key: read.key, ...count }))),
});

const OPTED_IN: CheckedTextOptions = { scopeWords: DEFAULT_SCOPE_WORDS, comparisons: true };

const built = (lines = LINES, options: CheckedTextOptions = OPTED_IN): CheckedText => {
  const result = checkedTextOf(evidence(lines), options);
  if (!result.ok) throw new Error(JSON.stringify(result.failure));
  return result.value;
};

const CHECKED = built();
const DEFAULT_OFF = built(LINES, {});

const outcome = (text: string, cites: readonly string[], checked: CheckedText = CHECKED): string => judgeSentences([{ text, cites }], checked).rejected[0]?.reason ?? 'kept';

describe('a count is stated only within the scope it was counted over', () => {
  it('keeps a figure of the input stated within the input, exact or with its label', () => {
    expect(outcome('The analysis of the input found 1 loop.', ['s1'])).toBe('kept');
    expect(outcome('The analysis of the input found ≥ 2 loops.', ['s2'])).toBe('kept');
  });

  it.each([
    ['The source holds exactly 1 loop in total.', 's1'],
    ['The source holds 1 loop.', 's1'],
    ['Overall there is 1 loop.', 's1'],
    ['There is 1 loop across the whole source.', 's1'],
    ['The graph has one loop.', 's1'],
    ['The source holds ≥ 2 loops in total.', 's2'],
    ['In all, at least 2 loops are in the database.', 's2'],
    ['The source holds no loops.', 's4'],
  ])('refuses a figure of the input stated as a total of the source: %s', (text, cite) => {
    expect(outcome(text, [cite])).toBe('count');
  });

  it('keeps a figure the line counts over the whole source', () => {
    expect(outcome('The source holds 3 widgets in total.', ['s3'])).toBe('kept');
  });

  it('refuses a figure that only a narrower count of the cited lines holds, though another cited line counts the source', () => {
    expect(outcome('The source holds 1 loop and 3 widgets in total.', ['s1', 's3'])).toBe('count');
  });

  it.each([
    ['There is 1 loop.', 's1'],
    ['The analysis found 1 loop.', 's1'],
    ['The analysis found one loop.', 's1'],
    ['The analysis found ≥ 2 loops.', 's2'],
  ])('refuses a figure of a scoped count that states no scope: %s', (text, cite) => {
    expect(outcome(text, [cite])).toBe('count');
  });

  it('keeps a figure that states its scope with a word the host gave, and refuses it under words that do not name that scope', () => {
    expect(outcome('There is 1 loop in the input.', ['s1'])).toBe('kept');
    const own = built(LINES, { scopeWords: { sourceWide: ['everywhere'], byScope: { input: ['in what was analysed'] } } });
    expect(outcome('There is 1 loop in what was analysed.', ['s1'], own)).toBe('kept');
    expect(outcome('There is 1 loop in the input.', ['s1'], own)).toBe('count');
    expect(outcome('There is 1 loop everywhere, in what was analysed.', ['s1'], own)).toBe('count');
  });

  it('leaves `one` as a pronoun alone', () => {
    expect(outcome('W-1 is one of the widgets the read listed.', ['s6', 'n1'])).not.toBe('count');
  });

  it('is off unless the host gives words of scope, and off on a checked text that carries no counts of its lines', () => {
    expect(outcome('The source holds exactly 1 loop in total.', ['s1'], DEFAULT_OFF)).toBe('kept');
    expect(outcome('There is 1 loop.', ['s1'], DEFAULT_OFF)).toBe('kept');
    const { lineCounts: _counts, ...direct } = CHECKED;
    expect(outcome('The source holds exactly 1 loop in total.', ['s1'], direct)).toBe('kept');
  });

  it.each<[string, unknown]>([
    ['an empty phrase', { sourceWide: ['  '], byScope: {} }],
    ['a phrase that is not text', { sourceWide: [], byScope: { input: [3] } }],
    ['a list that is not one', { sourceWide: 'in total', byScope: {} }],
  ])('refuses words of scope with %s', (_case, scopeWords) => {
    expect(checkedTextOf(evidence(), { scopeWords: scopeWords as never })).toMatchObject({ ok: false, failure: { kind: 'adapter', problem: 'invalid-scope-words', key: 'scopeWords' } });
  });
});

describe('an absence is stated only for a part that was examined in full', () => {
  it('keeps an absence in a part examined in full', () => {
    expect(outcome('No spread was found.', ['s5'])).toBe('kept');
    expect(outcome('The summary found no spread in the input.', ['s5'])).toBe('kept');
  });

  it.each(['No burst was found.', 'No drift was found.', 'No spread or burst was found.', 'Nothing was found.', 'Nothing unusual was found.', 'The summary found no movement.'])('refuses an absence in a part that was not examined in full, or in no named part: %s', (text) => {
    expect(outcome(text, ['s5'])).toBe('citation');
  });

  it('refuses a part that another cited line did not examine in full, and keeps it beside a line that gives no parts', () => {
    expect(outcome('No spread was found.', ['s5', 's7'])).toBe('citation');
    expect(outcome('No spread was found.', ['s5', 's6'])).toBe('kept');
  });

  it('keeps a statement that a part was not covered, which states no absence', () => {
    expect(outcome('The burst part was not covered.', ['s5'])).toBe('kept');
    expect(outcome('The drift part was examined only in part.', ['s5'])).toBe('kept');
  });

  it('judges an absence that cites only lines with no parts as before', () => {
    expect(outcome('No loop was found in the input.', ['s4'])).toBe('kept');
  });

  it.each<[string, readonly ReadPart[]]>([
    ['an empty name', [{ name: ' ', examined: 'full' }]],
    ['a name given twice', [{ name: 'spread', examined: 'full' }, { name: 'Spread', examined: 'none' }]],
    ['an unknown extent', [{ name: 'spread', examined: 'most' as never }]],
  ])('refuses parts with %s', (_case, parts) => {
    const result = checkedTextOf(evidence([{ key: 's5', line: 's5: summary', listed: [], parts }]));
    expect(result).toMatchObject({ ok: false, failure: { kind: 'adapter', problem: 'invalid-part', key: 's5' } });
  });
});

describe('a comparison of two values is kept only when both are shown and the order holds', () => {
  const all = ['n1', 'n2', 'n3', 'n4'];

  it.each(['W-2 has a higher score than W-1.', 'W-1 has a lower score than W-3.', "W-3's score is higher than W-1's.", 'W-2 has a greater score than W-3.', "W-2's stamp is later than W-1's.", 'W-1 has an earlier stamp than W-4.'])('keeps %s', (text) => {
    expect(outcome(text, all)).toBe('kept');
  });

  it.each(['W-1 has a higher score than W-2.', "W-1's score is higher than W-3's.", 'W-3 has a smaller score than W-1.', "W-1's stamp is later than W-2's.", 'W-3 has a higher score than W-4.', 'W-3 has a lower score than W-4.'])('refuses an order that does not hold, or a tie: %s', (text) => {
    expect(outcome(text, all)).toBe('comparison');
  });

  it('refuses a comparison with an element that is not cited', () => {
    expect(outcome('W-2 has a higher score than W-1.', ['n2'])).toBe('comparison');
  });

  it('refuses a masked value, a value that is no property, a date word for a number and two candidate properties', () => {
    expect(outcome('W-2 has a higher level than W-1.', all)).toBe('comparison');
    expect(outcome('W-2 has more links than W-1.', all)).toBe('comparison');
    expect(outcome('W-2 has a later score than W-1.', all)).toBe('comparison');
    expect(outcome('W-2 is higher than W-1.', all)).toBe('comparison');
  });

  it('refuses a negated comparison and one against no shown value', () => {
    expect(outcome('W-1 does not have a higher score than W-2.', all)).toBe('comparison');
    expect(outcome('W-2 has a higher score than the others.', all)).toBe('comparison');
  });

  it('compares a value with a figure a cited line holds', () => {
    expect(outcome('W-2 has a score higher than 0.2.', ['n2', 'n3'])).toBe('kept');
    expect(outcome('W-1 has a score higher than 0.2.', ['n1', 'n3'])).toBe('comparison');
  });

  it('leaves a quantity alone: `more than` with no element after it compares no two values', () => {
    expect(outcome('The analysis of the input found ≥ 2 loops, more than 1.', ['s1', 's2'])).not.toBe('comparison');
  });

  it('refuses a comparison when no values were sent: silence is no pass', () => {
    const { rankedValues: _values, ...direct } = CHECKED;
    expect(outcome('W-2 has a higher score than W-1.', all, direct)).toBe('comparison');
  });

  it('is off unless the host opts in', () => {
    expect(outcome('W-1 has a higher score than W-2.', all, DEFAULT_OFF)).toBe('kept');
  });
});

describe('the scope rule reads each clause and every form of a figure', () => {
  it('keeps a sentence with one clause in each scope, and a scope word beside a word of the whole in its clause', () => {
    expect(outcome('The source holds 3 widgets, and the analysis of the input found 1 loop.', ['s1', 's3'])).toBe('kept');
    expect(outcome('In total the analysis of the input found 1 loop.', ['s1'])).toBe('kept');
    expect(outcome('Overall, the analysis of the input found 1 loop.', ['s1'])).toBe('kept');
    expect(outcome('In the input, the analysis found 1 loop.', ['s1'])).toBe('kept');
    expect(outcome('The input held 1 loop.', ['s1'])).toBe('kept');
  });

  it('refuses a lower bound written in words, which carries no label, and keeps it in digits with its label', () => {
    expect(outcome('The analysis of the input found two loops.', ['s2'])).toBe('count');
    expect(outcome('The analysis of the input found ≥ 2 loops.', ['s2'])).toBe('kept');
  });

  it('reads an absence and `a single` as figures of the whole source', () => {
    expect(outcome('There are no loops anywhere in the source.', ['s4'])).toBe('count');
    expect(outcome('The whole source holds a single loop.', ['s1'])).toBe('count');
  });

  it('takes no scope from another clause when a clause of the sentence speaks of the whole source, and keeps a figure whose own clause names its scope', () => {
    expect(outcome('Across the whole source, 1 loop was found, per the analysis of the input.', ['s1'])).toBe('count');
    expect(outcome('The source holds 3 widgets, and the analysis of the input found 1 loop.', ['s1', 's3'])).toBe('kept');
  });
});

describe('the absence rule beside a line with parts reads bounds, other denials and honest limits', () => {
  it.each(['The summary of the input found no fewer than 3 spreads.', 'The summary found no more than 3 spreads in the input.'])('keeps a bound, which denies nothing: %s', (text) => {
    expect(outcome(text, ['s5'])).not.toBe('citation');
  });

  it.each(['The summary did not find any burst.', 'Burst is missing from the results.', 'Zero bursts were found.', 'No element was left out.'])('refuses %s', (text) => {
    expect(outcome(text, ['s5'])).not.toBe('kept');
  });

  it.each(['The burst part was not run, so its results are not available.', 'The results for burst were not returned.', 'The burst part stopped before it ended.'])('keeps an honest statement of a part that was not covered: %s', (text) => {
    expect(outcome(text, ['s5'])).toBe('kept');
  });

  it('reads a clause that names no part as of the part named just before it, and a bound with words inside it', () => {
    expect(outcome('Spread: none. Burst: not run.', ['s5'])).toBe('kept');
    expect(outcome('Burst: none. Spread: none.', ['s5'])).toBe('citation');
    expect(outcome('There is no higher count than 4 in the input.', ['s5'])).not.toBe('citation');
  });

  it('refuses an absence in a part that was not covered, though the sentence also says it stopped', () => {
    expect(outcome('No burst was found because the run stopped.', ['s5'])).toBe('citation');
  });

  it('takes an empty list of parts as no parts, and refuses parts that are not a list or a part that is not one', () => {
    const empty = built([{ key: 's5', line: 's5: summary', listed: [], parts: [] }]);
    expect(empty.readParts).toBeUndefined();
    expect(checkedTextOf(evidence([{ key: 's5', line: 's5: summary', listed: [], parts: 'spread' as never }]))).toMatchObject({ ok: false, failure: { problem: 'invalid-part' } });
    expect(checkedTextOf(evidence([{ key: 's5', line: 's5: summary', listed: [], parts: [null] as never }]))).toMatchObject({ ok: false, failure: { problem: 'invalid-part' } });
    expect(checkedTextOf(evidence(), { scopeWords: null as never })).toMatchObject({ ok: false, failure: { problem: 'invalid-scope-words' } });
  });
});

describe('the comparison rule reads lists, asides, chains, verbs and prepositions', () => {
  const all = ['n1', 'n2', 'n3', 'n4'];

  it.each([
    'W-3 has a higher score than W-1 and W-2.',
    'W-1, unlike W-2, has a higher score than W-3.',
    'W-1 has a score that is lower than W-2 and higher than W-3.',
    'W-1 and W-2 have higher scores than W-3.',
    'W-1 exceeds W-2 in score.',
    'The score of W-1 exceeds the score of W-2.',
    'W-1 has a score above that of W-2.',
    'W-1 outranks W-2 on score.',
    'W-1 has a higher score compared with W-2.',
    'W-2 trails W-1 in score.',
    'W-2 has a score higher than most.',
    'W-2 has a higher score than W-1, which is higher than W-3.',
    'W-2 has a higher score than W-1, which has a higher score than W-3.',
    "W-3's score is higher than W-1's and W-2's.",
    'W-3 has a higher score than W-1\u2019s and W-2\u2019s.',
    'W-3 has a higher score than W-1 and than W-2.',
    'W-3 has a higher score than W-1 and also W-2.',
    'W-3 has a higher score than W-1 and the score of W-2.',
    'W-1 is ahead of W-2 in score.',
    'W-1 beats W-2 on score.',
    'W-3 is behind W-1 in score.',
    'W-1 (unlike W-2) has a higher score than W-3.',
    'W-1 \u2014 unlike W-2 \u2014 has a higher score than W-3.',
    'W-1 - unlike W-2 - has a higher score than W-3.',
    'W-2 is newer than W-1, and W-1 than W-3.',
    'W-2, W-1, and W-4 are newer than W-3.',
    'W-2, W-1, W-4 are newer than W-3.',
    'W-2, as well as W-1, is newer than W-3.',
  ])('refuses %s', (text) => {
    expect(outcome(text, all)).toBe('comparison');
  });

  it.each([
    'W-2 has a higher score than W-1 and W-3.',
    'W-1, unlike W-2, has a lower score than W-3.',
    'W-3 has a score that is lower than W-2 and higher than W-1.',
    'W-2 and W-3 have higher scores than W-1.',
    'W-2 exceeds W-1 in score.',
    'W-2 has a score above that of W-3.',
    'W-1 trails W-2 in score.',
    'W-2 is later than W-1.',
    'W-2, at 0.31, has a higher score than W-1.',
    'W-2 (score 0.31) has a higher score than W-1 (0.12).',
    'W-2 has a score of 0.31, above W-1 at 0.12.',
    'W-1 has a lower score than W-2, which is higher than W-3.',
    'W-2 has a higher score than W-3, which has a higher score than W-1.',
    'W-2 is ahead of W-1 in score.',
    'W-2 beats W-1 on score.',
    'W-2 (unlike W-1) has a higher score than W-3.',
    'W-2 \u2014 unlike W-1 \u2014 has a higher score than W-3.',
    'W-2, W-4, and W-3 are newer than W-1.',
    'W-2, as well as W-4, is newer than W-3.',
    'The chosen widget (W-2) has a higher score than W-1.',
  ])('keeps %s', (text) => {
    expect(outcome(text, all)).toBe('kept');
  });

  it.each([
    ['The analysis ran later than the read.', ['s1']],
    ['The analysis of the input found 1 loop, later than expected.', ['s1']],
    ['W-1 appeared later than expected.', ['n1']],
    ['W-1 is listed above.', ['n1']],
    ['W-2 is listed above W-1.', ['n1', 'n2']],
    ['W-2 appears above W-1 in the list.', ['n1', 'n2']],
    ['W-1 is below W-2 in the table.', ['n1', 'n2']],
    ['W-4 is listed behind W-3.', ['n3', 'n4']],
    ['Although W-4 is not listed first, W-2 has a higher score than W-1.', ['n1', 'n2', 'n4']],
  ])('leaves a comparison of no shown values to the other checks: %s', (text, cites) => {
    expect(outcome(text, cites)).not.toBe('comparison');
  });
});

describe('the new fields of the checked text cross a worker thread whole', () => {
  it('judges the same after the structured clone a worker applies', () => {
    const sentences = [
      { text: 'The source holds 1 loop.', cites: ['s1'] },
      { text: 'No burst was found.', cites: ['s5'] },
      { text: 'W-1 has a higher score than W-2.', cites: ['n1', 'n2'] },
      { text: 'W-2 has a higher score than W-1.', cites: ['n1', 'n2'] },
    ];
    const cloned = structuredClone(CHECKED);
    expect(cloned.lineCounts).toEqual(CHECKED.lineCounts);
    expect(cloned.readParts).toEqual(CHECKED.readParts);
    expect(cloned.scopeWords).toEqual(CHECKED.scopeWords);
    expect(cloned.comparisons).toBe(true);
    expect(judgeInput(structuredClone({ sentences, text: CHECKED }))).toEqual(judgeSentences(sentences, CHECKED));
    expect(judgeSentences(sentences, cloned).rejected.map((each) => each.reason)).toEqual(['count', 'citation', 'comparison']);
  });
});
