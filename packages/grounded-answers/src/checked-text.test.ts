import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CountLabel, ReadRecord, SentenceCitations } from '@neburyx-kit/contracts';
import { checkedTextOf, judgeSentences, sentenceOf, type CheckedText, type HostElement, type HostEvidence, type RankedProperty, type Sentence } from './index.ts';

const fixture = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../schemas/fixtures/${name}.json`, import.meta.url)), 'utf8')) as unknown;
const citations = (name: string): SentenceCitations => fixture(`sentence-citations/${name}`) as SentenceCitations;
const records = (name: string): ReadRecord[] => citations(name).reads;

const refN1 = { sourceId: 's1', entityType: 'node-a', stableId: 'n1' };
const refN5 = { sourceId: 's1', entityType: 'node-a', stableId: 'n5' };
const refR1 = { form: 'stored', sourceId: 's1', type: 'rel-a', from: 'node-a', to: 'node-b', stableId: 'r1' } as const;

const line = (key: string, title: string, id: string, weight: string): string => `${key} | "widget" | title: "${title}" | id: "${id}" | weight: ${weight}`;
const n1: HostElement = {
  key: 'n1',
  line: line('n1', 'Alpha Crate', 'n1x', '900'),
  ref: refN1,
  type: 'widget',
  names: ['Alpha Crate', 'n1x'],
  values: [{ key: 'weight', text: '900', masked: false, dataClass: 'number' }],
  ranked: { ref: refN1, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '900' }] },
};
const n2: HostElement = {
  key: 'n2',
  line: line('n2', 'Beta Crate', 'n5x', '1200'),
  ref: refN5,
  type: 'widget',
  names: ['Beta Crate', 'n5x'],
  values: [{ key: 'weight', text: '1200', masked: false, dataClass: 'number' }],
  ranked: { ref: refN5, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '1200' }] },
};
const e1: HostElement = {
  key: 'e1',
  line: 'e1 | "rel-a" | n1 -> an end that was not read',
  ref: refR1,
  type: 'rel-a',
  names: [],
  ends: [['node-a', 'n1'], ['node-b', 'n9']],
  properties: [{ key: 'span', state: 'present', dataClass: 'number', text: '4' }],
};
const [readRecord, coverageRecord] = records('valid/read-lists-element');
if (readRecord === undefined || coverageRecord === undefined) throw new Error('fixture');
const base: HostEvidence = {
  text: [n1.line, n2.line, e1.line].join('\n'),
  elements: [n1, n2, e1],
  reads: [{ record: readRecord, line: 'c1: a read that listed n1 and e1' }, { record: coverageRecord, line: 'c2: coverage, page, 2 retrieved' }],
  typology: [{ key: 't1', line: 't1: entity type widget' }],
  descriptions: [{ id: 'm1', key: 'm1', line: 'm1: entity type widget: "a crate of goods"' }],
  counts: [{ key: 'e1', label: { quality: 'estimated', value: 40, scope: 'members' }, phrase: '~40 (estimated)' }],
  knownWords: ['crate'],
};
const built = (evidence: HostEvidence = base): CheckedText => {
  const result = checkedTextOf(evidence);
  if (!result.ok) throw new Error(JSON.stringify(result.failure));
  return result.value;
};
const failure = (evidence: HostEvidence): unknown => {
  const result = checkedTextOf(evidence);
  return result.ok ? 'built' : result.failure;
};
const { counts: _counts, ...withoutCounts } = base;
const withElements = (...elements: HostElement[]): HostEvidence => ({ ...withoutCounts, elements });
const label = (value: object): CountLabel => value as CountLabel;

describe('checkedTextOf refuses evidence the contracts refuse, forwarding code and path', () => {
  it('forwards a read record that fails checkReadRecord', () => {
    const bad = fixture('read-record/semantic-invalid/retrieved-scope-mismatch__coverage') as ReadRecord;
    expect(failure({ ...base, reads: [{ record: bad, line: 'c1: a read' }] })).toEqual({ kind: 'contract', issues: [{ code: 'retrieved-scope-mismatch', path: 'reads.0.record.coverage.retrieved.scope' }] });
  });

  it('forwards ranked values that fail checkRankedValues', () => {
    const bad = fixture('ranked-values/semantic-invalid/duplicate-value-key__same-key') as NonNullable<HostElement['ranked']>;
    expect(failure(withElements({ ...n1, ranked: { ...bad, ref: refN1 } }))).toEqual({ kind: 'contract', issues: [{ code: 'duplicate-value-key', path: expect.stringMatching(/^elements\.0\.ranked/u) as unknown as string }] });
  });

  it('forwards a count label that fails the strict count schema as a contract issue, not an adapter error', () => {
    const result = failure({ ...base, counts: [{ key: 'e1', label: label({ quality: 'unknown', scope: 'members', value: 4 }) }] });
    expect(result).toMatchObject({ kind: 'contract' });
    expect(JSON.stringify(result)).toContain('counts.0.label');
  });
});

describe('checkedTextOf names the problems the contracts do not express', () => {
  it('refuses two lines with one key', () => {
    expect(failure(withElements(n1, { ...n2, key: 'n1' }))).toMatchObject({ kind: 'adapter', problem: 'duplicate-key', key: 'n1' });
  });

  it('refuses a key of the wrong kind', () => {
    expect(failure(withElements({ ...n1, key: 'm1' }))).toMatchObject({ kind: 'adapter', problem: 'wrong-key-kind', key: 'm1' });
    expect(failure({ ...base, typology: [{ key: 'n7', line: 'x' }] })).toMatchObject({ problem: 'wrong-key-kind', key: 'n7' });
    expect(failure({ ...base, descriptions: [{ id: 'd', key: 't9', line: 'x' }] })).toMatchObject({ problem: 'wrong-key-kind', key: 't9' });
  });

  it('refuses two elements with one reference and two descriptions with one id', () => {
    expect(failure(withElements(n1, { ...n2, ref: refN1, ranked: undefined }))).toMatchObject({ problem: 'ambiguous-reference', key: 'n2' });
    expect(failure({ ...base, descriptions: [{ id: 'm1', key: 'm1', line: 'a' }, { id: 'm1', key: 'm2', line: 'b' }] })).toMatchObject({ problem: 'ambiguous-description', key: 'm1' });
  });

  it('refuses a read whose listed references match no element line', () => {
    const lonely: ReadRecord = { ...(readRecord as Extract<ReadRecord, { kind: 'read' }>), listed: [{ sourceId: 's1', entityType: 'node-a', stableId: 'zz' }] };
    expect(failure({ ...base, reads: [{ record: lonely, line: 'c1: a read' }] })).toMatchObject({ problem: 'read-lists-no-element', key: 'c1' });
  });

  it('refuses an estimated or lower-bound label without a phrase, or with an empty one', () => {
    const estimated = label({ quality: 'estimated', value: 40, scope: 'members' });
    const bound = label({ quality: 'lowerBound', value: 40, scope: 'members' });
    expect(failure({ ...base, counts: [{ key: 'e1', label: estimated }] })).toMatchObject({ problem: 'missing-phrase', key: 'e1' });
    expect(failure({ ...base, counts: [{ key: 'e1', label: bound, phrase: '  ' }] })).toMatchObject({ problem: 'missing-phrase', key: 'e1' });
  });

  it('refuses a present ordered value that does not read, and a ranked record of another element', () => {
    const unreadable = { key: 'span', state: 'present', dataClass: 'number', text: '1,5' } as const;
    expect(failure(withElements({ ...e1, properties: [unreadable] }))).toMatchObject({ problem: 'unreadable-ordered-value', key: 'e1' });
    expect(failure(withElements({ ...n1, ranked: { ...(n1.ranked as NonNullable<HostElement['ranked']>), ref: refN5 } }))).toMatchObject({ problem: 'ranked-ref-mismatch', key: 'n1' });
  });

  it('refuses a property named twice, and a count for a line that is not held', () => {
    expect(failure(withElements({ ...n1, properties: [{ key: 'weight', state: 'present', dataClass: 'number', text: '3' }] }))).toMatchObject({ problem: 'duplicate-property', key: 'n1' });
    expect(failure({ ...base, counts: [{ key: 'e9', label: label({ quality: 'unknown', scope: 'members' }) }] })).toMatchObject({ problem: 'unresolved-line', key: 'e9' });
  });
});

describe('sentenceOf', () => {
  const failed = (name: string): unknown => {
    const result = sentenceOf('A statement.', fixture(name) as SentenceCitations, base);
    return result.ok ? result.value : result.failure;
  };

  it('fails with the contract code and the path of the sentence', () => {
    expect(failed('sentence-citations/semantic-invalid/unknown-read__no-record')).toEqual({ kind: 'contract', issues: [{ code: 'unknown-read', path: 'citations.0.key' }] });
    expect(failed('sentence-citations/semantic-invalid/unknown-coverage__no-record')).toEqual({ kind: 'contract', issues: [{ code: 'unknown-coverage', path: 'citations.0.key' }] });
    expect(failed('sentence-citations/semantic-invalid/unlisted-element__read-does-not-list-it')).toEqual({ kind: 'contract', issues: [{ code: 'unlisted-element', path: 'citations.1.ref' }] });
  });

  it('fails with an explicit error for a valid description id or element reference that resolves to no line', () => {
    const description = sentenceOf('x', { citations: [{ kind: 'description', id: 'm7' }], reads: [] }, base);
    expect(description).toEqual({ ok: false, failure: { kind: 'adapter', problem: 'unresolved-description', key: 'm7', path: 'citations.0.id' } });
    const element = sentenceOf('x', { citations: [{ kind: 'element', ref: { sourceId: 's1', entityType: 'node-a', stableId: 'nope' } }], reads: [] }, base);
    expect(element).toMatchObject({ ok: false, failure: { kind: 'adapter', problem: 'unresolved-reference', path: 'citations.0.ref' } });
  });

  it('refuses a read or coverage citation whose line the evidence does not hold', () => {
    const result = sentenceOf('x', citations('valid/read-lists-element'), { ...base, reads: [] });
    expect(result).toMatchObject({ ok: false, failure: { problem: 'unresolved-line', key: 'c1' } });
  });

  it('gives each read, coverage, description and element citation the key of its own line', () => {
    expect(sentenceOf('x', citations('valid/read-lists-element'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['c1', 'n1'] } });
    expect(sentenceOf('x', citations('valid/coverage-only'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['c2'] } });
    expect(sentenceOf('x', citations('valid/description-only'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['m1'] } });
    expect(sentenceOf('x', citations('valid/edge-citation'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['c1', 'e1'] } });
  });
});

describe('what checkedTextOf builds', () => {
  it('holds data only: it survives a structured clone', () => {
    const checked = built();
    expect(structuredClone(checked)).toEqual(checked);
  });

  it('keeps the text sent apart from the exact keys and the sent values', () => {
    const checked = built(withElements({ ...n1, values: [{ key: 'weight', text: '900.0', masked: false, dataClass: 'number' }], ranked: { ref: refN1, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '900' }] } }));
    expect(checked.text).toBe(base.text);
    expect(checked.text).toContain('weight: 900');
    expect(checked.elementValues?.get('n1')).toEqual([{ key: 'weight', text: '900.0', masked: false }]);
    expect(checked.rankedValues?.get('n1')).toEqual([{ key: 'weight', dataClass: 'number', value: '900' }]);
  });

  it('converts only present ordered values, and keeps key and class of the others', () => {
    const checked = built(withElements({
      ...n1,
      ranked: { ref: refN1, values: [{ key: 'seen', state: 'present', dataClass: 'dateTime', text: '2026-01-02T03:04:05Z' }, { key: 'label', state: 'present', dataClass: 'text', text: 'abc' }, { key: 'secret', state: 'masked' }, { key: 'gone', state: 'unavailable' }] },
      properties: [{ key: 'secret', state: 'masked', dataClass: 'number' }, { key: 'flag', state: 'present', dataClass: 'boolean', text: 'true' }],
    }));
    expect(checked.rankedValues?.get('n1')).toEqual([
      { key: 'seen', dataClass: 'dateTime', value: expect.stringMatching(/^\d+$/u) as unknown as string },
      { key: 'label', dataClass: 'text' },
      { key: 'secret', dataClass: 'number' },
      { key: 'gone', dataClass: 'unavailable' },
      { key: 'flag', dataClass: 'boolean' },
    ]);
  });

  it('adds an exact label to nothing, an unknown label to the unknown keys and an inexact one with its phrase', () => {
    const checked = built({ ...base, counts: [{ key: 'e1', label: label({ quality: 'exact', value: 3, scope: 'input' }) }, { key: 'n1', label: label({ quality: 'unknown', scope: 'members' }) }, { key: 'n2', label: label({ quality: 'estimated', value: 40, scope: 'members' }), phrase: '~40 (estimated)' }] });
    expect(checked.inexactCounts).toEqual([{ phrase: '~40 (estimated)', value: '40' }]);
    expect([...checked.unknownCountKeys]).toEqual(['n1']);
  });

  it('resolves a read to its element keys and holds every line kind', () => {
    const checked = built();
    expect(checked.readElements?.get('c1')).toEqual(['n1', 'e1']);
    expect([...(checked.readKeys ?? [])].sort()).toEqual(['c1', 'c2', 't1']);
    expect([...(checked.descriptionKeys ?? [])]).toEqual(['m1']);
    expect([...checked.keys.keys()].sort()).toEqual(['c1', 'c2', 'e1', 'm1', 'n1', 'n2', 't1']);
    expect(checked.elementEnds?.get('n1')).toEqual([['node-a', 'n1']]);
    expect(checked.elementTypes?.get('e1')).toBe('relationship rel-a');
  });
});

describe('a round trip from the contracts fixtures to a judged answer', () => {
  const cited = (name: string, text: string): ReturnType<typeof judgeSentences> => {
    const sentence = sentenceOf(text, citations(name), base);
    if (!sentence.ok) throw new Error(JSON.stringify(sentence.failure));
    return judgeSentences([sentence.value], built());
  };

  it('keeps the coverage-only fixture sentence', () => {
    expect(cited('valid/coverage-only', 'The coverage line says the page held two.').kept).toHaveLength(1);
  });

  it('keeps a sentence that cites a read and an element it listed, and one that cites an edge', () => {
    expect(cited('valid/read-lists-element', 'Alpha Crate has weight 900.').kept).toHaveLength(1);
    expect(cited('valid/edge-citation', 'The link is a rel-a link.').kept).toHaveLength(1);
  });

  it('refuses the wrong-read negative before judging', () => {
    const result = sentenceOf('x', citations('semantic-invalid/unknown-read__key-is-a-coverage-record'), base);
    expect(result).toMatchObject({ ok: false, failure: { kind: 'contract', issues: [{ code: 'unknown-read' }] } });
  });
});

const direct = (): CheckedText => {
  const lines = new Map<string, string>([['n1', n1.line], ['n2', n2.line], ['e1', e1.line], ['c1', 'c1: a read that listed n1 and e1'], ['c2', 'c2: coverage, page, 2 retrieved'], ['t1', 't1: entity type widget'], ['m1', 'm1: entity type widget: "a crate of goods"']]);
  const ranked = (value: string): RankedProperty[] => [{ key: 'weight', dataClass: 'number', value }];
  return {
    text: base.text,
    keys: new Map([...lines.keys()].map((key) => [key, true])),
    lines,
    inexactCounts: [{ phrase: '~40 (estimated)', value: '40' }],
    unknownCountKeys: new Set(),
    readKeys: new Set(['c1', 'c2', 't1']),
    descriptionKeys: new Set(['m1']),
    elementTypes: new Map([['n1', 'entity widget'], ['n2', 'entity widget'], ['e1', 'relationship rel-a']]),
    knownWords: ['crate'],
    elementNames: new Map([['n1', ['Alpha Crate', 'n1x']], ['n2', ['Beta Crate', 'n5x']], ['e1', []]]),
    propertyKeys: new Map([['n1', ['weight']], ['n2', ['weight']], ['e1', []]]),
    readElements: new Map([['c1', ['n1', 'e1']]]),
    elementEnds: new Map([['n1', [['node-a', 'n1']]], ['n2', [['node-a', 'n5']]], ['e1', [['node-a', 'n1'], ['node-b', 'n9']]]]),
    rankedValues: new Map([['n1', ranked('900')], ['n2', ranked('1200')], ['e1', [{ key: 'span', dataClass: 'number', value: '4' }]]]),
    elementValues: new Map([['n1', [{ key: 'weight', text: '900', masked: false }]], ['n2', [{ key: 'weight', text: '1200', masked: false }]], ['e1', []]]),
  };
};

describe('judging with a CheckedText built directly and one built by checkedTextOf', () => {
  it('builds the same data', () => {
    expect(built()).toEqual(direct());
  });

  const cases: readonly { readonly name: string; readonly sentence: Sentence; readonly reason: string }[] = [
    { name: 'kept', sentence: { text: 'Alpha Crate has weight 900.', cites: ['n1'] }, reason: 'kept' },
    { name: 'verdict', sentence: { text: 'Alpha Crate is proof of a lot.', cites: ['n1'] }, reason: 'verdict' },
    { name: 'key', sentence: { text: 'n1 is heavy.', cites: ['n1'] }, reason: 'key' },
    { name: 'citation', sentence: { text: 'Alpha Crate has weight 900.', cites: ['n9'] }, reason: 'citation' },
    { name: 'number', sentence: { text: 'Alpha Crate has weight 777.', cites: ['n1'] }, reason: 'number' },
    { name: 'count', sentence: { text: 'The link joins 40 members.', cites: ['e1'] }, reason: 'count' },
    { name: 'comparison', sentence: { text: 'Alpha Crate has the highest weight.', cites: ['n1', 'n2'] }, reason: 'comparison' },
    { name: 'name', sentence: { text: 'Zorblat Quux arrived.', cites: ['n1'] }, reason: 'name' },
    { name: 'typology citation', sentence: { text: 'The widget type exists.', cites: ['t1'] }, reason: 'kept' },
  ];

  it.each(cases)('is identical for $name', ({ sentence, reason }) => {
    const first = judgeSentences([sentence], direct());
    const second = judgeSentences([sentence], built());
    expect(second).toEqual(first);
    expect(first.rejected[0]?.reason ?? 'kept').toBe(reason);
  });

  it('is identical for an unavailable property whose key makes a ranking prefix ambiguous', () => {
    const extra = [{ key: 'weightNote', state: 'unavailable' }] as const;
    const evidence = withElements(n1, { ...n2, properties: extra }, e1);
    const checked = built(evidence);
    const by = direct();
    const handmade: CheckedText = { ...by, rankedValues: new Map([...(by.rankedValues ?? [])].map(([key, values]) => [key, key === 'n2' ? [...values, { key: 'weightNote', dataClass: 'unavailable' }] : values])) };
    const sentence = { text: 'Beta Crate has the highest weight.', cites: ['n1', 'n2'] };
    expect(judgeSentences([sentence], checked)).toEqual(judgeSentences([sentence], handmade));
    expect(checked.rankedValues?.get('n2')).toEqual([{ key: 'weight', dataClass: 'number', value: '1200' }, { key: 'weightNote', dataClass: 'unavailable' }]);
  });
});

describe('a sentence that cites a read line and an element that read did not list', () => {
  const sentence: Sentence = { text: 'Beta Crate has weight 1200.', cites: ['c1', 'n2'] };

  it('is kept on the direct path, as the pinned engine keeps it', () => {
    expect(judgeSentences([sentence], built()).kept).toHaveLength(1);
    expect(judgeSentences([sentence], direct()).kept).toHaveLength(1);
  });

  it('is refused with unlisted-element when its structured citations go through sentenceOf', () => {
    const structured = fixture('sentence-citations/semantic-invalid/unlisted-element__read-does-not-list-it') as SentenceCitations;
    expect(sentenceOf(sentence.text, structured, base)).toEqual({ ok: false, failure: { kind: 'contract', issues: [{ code: 'unlisted-element', path: 'citations.1.ref' }] } });
  });
});
