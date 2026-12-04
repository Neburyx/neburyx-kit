import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseWith, rankedValuesSchema, readRecordSchema, sentenceCitationsSchema } from '@neburyx-kit/contracts';
import type { CountLabel, RankedValues, ReadRecord, SentenceCitations } from '@neburyx-kit/contracts';
import { checkedTextOf, judgeSentences, removalNoteOf, sentenceOf, type CheckedText, type HostApplicationRead, type HostElement, type HostEvidence, type HostRankedProperty, type HostRead, type RankedProperty, type Remainder, type Sentence } from './index.ts';

const json = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../schemas/fixtures/${name}.json`, import.meta.url)), 'utf8')) as unknown;

function parsedFixture<T>(parse: (input: unknown) => { ok: true; value: T } | { ok: false }, name: string): T {
  const result = parse(json(name));
  if (!result.ok) throw new Error(`fixture ${name} does not parse`);
  return result.value;
}
const citations = (name: string): SentenceCitations => parsedFixture((input) => parseWith(sentenceCitationsSchema, input), `sentence-citations/${name}`);
const readRecord = (name: string): ReadRecord => parsedFixture((input) => parseWith(readRecordSchema, input), `read-record/${name}`);
const rankedValues = (name: string): RankedValues => parsedFixture((input) => parseWith(rankedValuesSchema, input), `ranked-values/${name}`);

/** The contracts' fixtures key a read `c1`; a read line of the text sent is keyed `s1`. */
const rekeyed = (value: SentenceCitations, from: string, to: string): SentenceCitations => ({
  citations: value.citations.map((citation) => (citation.kind === 'read' && citation.key === from ? { ...citation, key: to } : citation)),
  reads: value.reads.map((record) => (record.kind === 'read' && record.key === from ? { ...record, key: to } : record)),
});
const readsFixture = (name: string): SentenceCitations => rekeyed(citations(name), 'c1', 's1');

const refN1 = { sourceId: 's1', entityType: 'node-a', stableId: 'n1' };
const refN5 = { sourceId: 's1', entityType: 'node-a', stableId: 'n5' };
const refR1 = { form: 'stored', sourceId: 's1', type: 'rel-a', from: 'node-a', to: 'node-b', stableId: 'r1' } as const;
const refR2 = { ...refR1, stableId: 'r2' } as const;

const line = (key: string, title: string, id: string, weight: string): string => `${key} | "widget" | title: "${title}" | id: "${id}" | weight: ${weight}`;
const present = (key: string, text: string, dataClass = 'number'): HostElement['values'] => [{ key, text, masked: false, dataClass }];
const n1: HostElement = {
  key: 'n1',
  line: line('n1', 'Alpha Crate', 'n1x', '900'),
  ref: refN1,
  type: 'widget',
  names: ['Alpha Crate', 'n1x'],
  values: present('weight', '900'),
  ranked: { ref: refN1, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '900' }] },
};
const n2: HostElement = {
  key: 'n2',
  line: line('n2', 'Beta Crate', 'n5x', '1200'),
  ref: refN5,
  type: 'widget',
  names: ['Beta Crate', 'n5x'],
  values: present('weight', '1200'),
  ranked: { ref: refN5, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '1200' }] },
};
const e1: HostElement = {
  key: 'e1',
  line: 'e1 | "rel-a" | an end -> another end | members: ~40 (estimated) | span: 4',
  ref: refR1,
  type: 'rel-a',
  names: [],
  ends: [['node-a', 'n1'], ['node-b', 'n9']],
  values: present('span', '4'),
  properties: [{ key: 'span', state: 'present', dataClass: 'number', text: '4' }],
};
const e2: HostElement = {
  key: 'e2',
  line: 'e2 | "rel-a" | an end -> another end | span: 9',
  ref: refR2,
  type: 'rel-a',
  names: [],
  ends: [['node-a', 'n5'], ['node-b', 'n9']],
  values: present('span', '9'),
  properties: [{ key: 'span', state: 'present', dataClass: 'number', text: '9' }],
};

const fixtureReads = readsFixture('valid/read-lists-element').reads;
const [listedRead, coverageRecord] = fixtureReads;
if (listedRead?.kind !== 'read' || coverageRecord?.kind !== 'coverage') throw new Error('fixture');
const base: HostEvidence = {
  text: [n1.line, n2.line, e1.line, e2.line].join('\n'),
  elements: [n1, n2, e1, e2],
  reads: [{ record: listedRead, line: 's1: a read that listed n1 and e1' }, { record: coverageRecord, line: 'c2: coverage, page, 2 retrieved' }],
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
const withElements = (...elements: HostElement[]): HostEvidence => ({ ...withoutCounts, elements: [...elements, ...[n1, n2, e1, e2].filter((link) => !elements.some((element) => element.key === link.key))] });
/** A label the contracts refuse is written explicitly: the types do not allow it. */
const refusedLabel = (value: object): CountLabel => value as CountLabel;
const coverageOf = (retrieved: CountLabel, notRetrieved: CountLabel) => ({ scope: 'page', retrieved, notRetrieved, uncounted: 0 }) as const;
const exactNone: CountLabel = { quality: 'exact', value: 0, scope: 'not-retrieved' };
const readWith = (retrieved: CountLabel, notRetrieved: CountLabel, readLine: string, phrases?: { retrieved?: string }): HostEvidence => ({
  ...withoutCounts,
  reads: [{ record: { ...listedRead, coverage: coverageOf(retrieved, notRetrieved) }, line: readLine, ...(phrases === undefined ? {} : { phrases }) }],
});

describe('checkedTextOf refuses evidence the contracts refuse, forwarding code and path', () => {
  it('forwards a read record that fails checkReadRecord', () => {
    const bad = readRecord('semantic-invalid/retrieved-scope-mismatch__coverage');
    expect(failure({ ...base, reads: [{ record: { ...bad, key: 's1' }, line: 's1: a read' }] })).toEqual({ kind: 'contract', issues: [{ code: 'retrieved-scope-mismatch', path: 'reads.0.record.coverage.retrieved.scope' }] });
  });

  it('gives the contract issue of a record with an empty key before any key-kind problem', () => {
    const result = failure({ ...base, reads: [{ record: { ...coverageRecord, key: '' }, line: 'x' }] });
    expect(result).toMatchObject({ kind: 'contract', issues: [{ path: 'reads.0.record.key' }] });
  });

  it('forwards ranked values that fail checkRankedValues', () => {
    const bad = parsedFixture((input) => parseWith(rankedValuesSchema, input), 'ranked-values/semantic-invalid/duplicate-value-key__same-key');
    expect(failure(withElements({ ...n1, ranked: { ...bad, ref: refN1 } }))).toMatchObject({ kind: 'contract', issues: [{ code: 'duplicate-value-key' }] });
  });

  it('forwards a count label that fails the strict count schema as a contract issue, not an adapter error', () => {
    const result = failure({ ...base, counts: [{ key: 'e1', label: refusedLabel({ quality: 'unknown', scope: 'members', value: 4 }) }] });
    expect(result).toMatchObject({ kind: 'contract' });
    expect(JSON.stringify(result)).toContain('counts.0.label');
  });
});

describe('checkedTextOf names the problems the contracts do not express', () => {
  it('refuses two lines with one key', () => {
    expect(failure(withElements(n1, { ...n2, key: 'n1' }))).toMatchObject({ kind: 'adapter', problem: 'duplicate-key', key: 'n1' });
  });

  it('keeps the kinds of line apart: elements, reads, coverage, typology and descriptions each have their own key form', () => {
    expect(failure(withElements({ ...n1, key: 'm1' }))).toMatchObject({ problem: 'wrong-key-kind', key: 'm1' });
    expect(failure(withElements({ ...n1, key: 'a1' }))).toMatchObject({ problem: 'wrong-key-kind', key: 'a1' });
    expect(failure({ ...base, reads: [{ record: { ...listedRead, key: 'c1' }, line: 'x' }] })).toMatchObject({ problem: 'wrong-key-kind', key: 'c1' });
    expect(failure({ ...base, reads: [{ record: { ...coverageRecord, key: 's3' }, line: 'x' }] })).toMatchObject({ problem: 'wrong-key-kind', key: 's3' });
    expect(failure({ ...base, typology: [{ key: 'n7', line: 'x' }] })).toMatchObject({ problem: 'wrong-key-kind', key: 'n7' });
    expect(failure({ ...base, descriptions: [{ id: 'd', key: 't9', line: 'x' }] })).toMatchObject({ problem: 'wrong-key-kind', key: 't9' });
  });

  it('refuses two elements with one reference and two descriptions with one id', () => {
    const { ranked: _ranked, ...unranked } = n2;
    expect(failure(withElements(n1, { ...unranked, ref: refN1 }))).toMatchObject({ problem: 'ambiguous-reference', key: 'n2' });
    expect(failure({ ...base, descriptions: [{ id: 'm1', key: 'm1', line: 'a' }, { id: 'm1', key: 'm2', line: 'b' }] })).toMatchObject({ problem: 'ambiguous-description', key: 'm1' });
  });

  it('refuses a read that lists a reference no element line matches, even when another one resolves, naming that reference', () => {
    const partly = { ...listedRead, listed: [...listedRead.listed, { sourceId: 's1', entityType: 'node-a', stableId: 'zz' }] };
    expect(failure({ ...base, reads: [{ record: partly, line: 's1: a read' }] })).toMatchObject({ problem: 'unresolved-reference', key: 's1', path: `reads.0.record.listed.${listedRead.listed.length}` });
  });

  it('accepts a read that lists nothing', () => {
    expect(failure({ ...base, reads: [{ record: { ...listedRead, listed: [] }, line: 's1: an empty read' }] })).toBe('built');
    expect(built({ ...base, reads: [{ record: { ...listedRead, listed: [] }, line: 's1: an empty read' }] }).readElements?.get('s1')).toEqual([]);
  });

  it('refuses a ranked record of another element', () => {
    expect(failure(withElements({ ...n1, ranked: { ...rankedValues('valid/two-values'), ref: refN5 } }))).toMatchObject({ problem: 'ranked-ref-mismatch', key: 'n1' });
  });

  it('refuses a property named twice', () => {
    expect(failure(withElements({ ...n1, properties: [{ key: 'weight', state: 'present', dataClass: 'number', text: '3' }] }))).toMatchObject({ problem: 'duplicate-property', key: 'n1' });
  });

  it('refuses property metadata that conflicts with the value the line sent', () => {
    const maskedSent = [{ key: 'weight', text: '(masked)', masked: true, dataClass: 'number' }];
    expect(failure(withElements({ ...n1, values: maskedSent }))).toMatchObject({ problem: 'conflicting-property', key: 'n1' });
    expect(failure(withElements({ ...n1, values: present('weight', '900', 'text') }))).toMatchObject({ problem: 'conflicting-property', key: 'n1' });
    const shown = present('weight', '900');
    expect(failure(withElements({ ...n1, values: shown, ranked: { ref: refN1, values: [{ key: 'weight', state: 'masked' }] } }))).toMatchObject({ problem: 'conflicting-property' });
    expect(failure(withElements({ ...n1, values: shown, ranked: { ref: refN1, values: [{ key: 'weight', state: 'unavailable' }] } }))).toMatchObject({ problem: 'conflicting-property' });
  });
});

describe('an ordered value that was sent but does not read is kept with no order', () => {
  const sentText = '1,5';
  const unreadable: HostRankedProperty = { key: 'weight', state: 'present', dataClass: 'number', text: sentText };
  const withWeight = (element: HostElement, extra: Partial<HostElement>): HostElement => {
    const { values: _values, ranked: _ranked, properties: _properties, ...rest } = element;
    return { ...rest, ...extra };
  };
  const lineOf = (weight: string | undefined): string => `n2 | "widget" | title: "Beta Crate" | id: "n5x"${weight === undefined ? '' : ` | weight: ${weight}`}`;
  const unordered = withWeight({ ...n2, line: lineOf(sentText) }, { values: present('weight', sentText), properties: [unreadable] });
  const maskedWeight = withWeight({ ...n2, line: lineOf('(masked)') }, { values: [{ key: 'weight', text: '(masked)', masked: true, dataClass: 'number' }], properties: [{ key: 'weight', state: 'masked', dataClass: 'number' }] });
  const missingWeight = withWeight({ ...n2, line: lineOf(undefined) }, { values: [], properties: [] });
  /** The evidence is written from the lines of the elements it holds, so what the text says of n2 is what n2 sent. */
  const evidenceOf = (element: HostElement): HostEvidence => {
    const evidence = withElements(n1, element);
    return { ...evidence, text: evidence.elements.map((held) => held.line).join('\n') };
  };
  const rankedOf = (element: HostElement) => built(evidenceOf(element)).rankedValues?.get('n2');
  const outcome = (statement: string, element: HostElement): string => judgeSentences([{ text: statement, cites: ['n1', 'n2'] }], built(evidenceOf(element))).rejected[0]?.reason ?? 'kept';
  const ranking = 'Beta Crate has the highest weight.';
  const statements = ['Alpha Crate has the lowest weight.', ranking, 'Alpha Crate and Beta Crate differ in weight.'];

  it('accepts a present value that does not read, with or without the sent value, on an entity and on a relationship, and keeps its key and class and no order', () => {
    expect(rankedOf(withWeight({ ...n2, line: lineOf(sentText) }, { properties: [unreadable] }))).toEqual([{ key: 'weight', dataClass: 'number' }]);
    expect(rankedOf(unordered)).toEqual([{ key: 'weight', dataClass: 'number' }]);
    const date = withWeight(n2, { properties: [{ key: 'seen', state: 'present', dataClass: 'date', text: '2026-02-30' }], values: present('seen', '2026-02-30', 'date') });
    expect(rankedOf(date)).toEqual([{ key: 'seen', dataClass: 'date' }]);
    const span = { ...e1, values: present('span', '4,5'), properties: [{ key: 'span', state: 'present', dataClass: 'number', text: '4,5' } as const] };
    expect(built(withElements(span)).rankedValues?.get('e1')).toEqual([{ key: 'span', dataClass: 'number' }]);
  });

  it('keeps refusing a sent value and a ranked value that tell different stories', () => {
    const refused = (extra: Partial<HostElement>) => failure(evidenceOf(withWeight(n2, extra)));
    expect(refused({ values: present('weight', 'abc'), properties: [unreadable] })).toMatchObject({ problem: 'conflicting-property', key: 'n2' });
    expect(refused({ values: present('weight', sentText), properties: [{ key: 'weight', state: 'present', dataClass: 'number', text: '15' }] })).toMatchObject({ problem: 'conflicting-property' });
    expect(refused({ values: present('weight', '15'), properties: [unreadable] })).toMatchObject({ problem: 'conflicting-property' });
    expect(refused({ values: [{ key: 'weight', text: sentText, masked: true, dataClass: 'number' }], properties: [unreadable] })).toMatchObject({ problem: 'conflicting-property' });
    expect(refused({ values: present('weight', sentText, 'text'), properties: [unreadable] })).toMatchObject({ problem: 'conflicting-property' });
  });

  it('is verified with a readable value, and never by an unreadable one, whose statements read as a masked or a missing value\'s do', () => {
    const readable = withWeight({ ...n2, line: lineOf('1200') }, { values: present('weight', '1200'), properties: [{ key: 'weight', state: 'present', dataClass: 'number', text: '1200' }] });
    for (const statement of statements) expect(outcome(statement, readable), statement).toBe('kept');
    for (const statement of statements) {
      const reason = outcome(statement, unordered);
      expect(reason, statement).not.toBe('kept');
      expect(reason, statement).toBe(outcome(statement, maskedWeight));
      expect(reason, statement).toBe(outcome(statement, missingWeight));
    }
  });

  it('holds the key and the class of an unreadable and of a masked value and none of a missing one; only the unmasked value keeps its sent text', () => {
    const held = (element: HostElement) => ({ ranked: rankedOf(element), keys: built(evidenceOf(element)).propertyKeys?.get('n2'), values: built(evidenceOf(element)).elementValues?.get('n2') });
    expect(held(unordered)).toEqual({ ranked: [{ key: 'weight', dataClass: 'number' }], keys: ['weight'], values: [{ key: 'weight', text: sentText, masked: false }] });
    expect(held(maskedWeight)).toEqual({ ranked: [{ key: 'weight', dataClass: 'number' }], keys: ['weight'], values: [{ key: 'weight', text: '(masked)', masked: true }] });
    expect(held(missingWeight)).toEqual({ ranked: [], keys: [], values: [] });
  });

  it('gives a readable value the order it had', () => {
    expect(rankedOf(withWeight(n2, { values: present('weight', '1200'), properties: [{ key: 'weight', state: 'present', dataClass: 'number', text: '1200' }] }))).toEqual([{ key: 'weight', dataClass: 'number', value: '1200' }]);
    expect(built(withElements(e1)).rankedValues?.get('e1')).toEqual([{ key: 'span', dataClass: 'number', value: '4' }]);
  });
});

describe('property evidence that contradicts itself is refused', () => {
  it('refuses a ranked value that differs from the value its line sent', () => {
    const ranked: RankedValues = { ref: refN1, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '100' }] };
    expect(failure(withElements({ ...n1, values: present('weight', '8'), ranked }))).toMatchObject({ problem: 'conflicting-property', key: 'n1' });
    expect(failure(withElements({ ...n1, values: present('weight', 'eight'), ranked }))).toMatchObject({ problem: 'conflicting-property' });
    const text: RankedValues = { ref: refN1, values: [{ key: 'weight', state: 'present', dataClass: 'text', text: 'abc' }] };
    expect(failure(withElements({ ...n1, values: present('weight', 'abd', 'text'), ranked: text }))).toMatchObject({ problem: 'conflicting-property' });
    expect(failure(withElements({ ...n1, values: present('weight', 'abc', 'text'), ranked: text }))).toBe('built');
  });

  it('accepts equivalent spellings of one value', () => {
    const number: RankedValues = { ref: refN1, values: [{ key: 'weight', state: 'present', dataClass: 'number', text: '900' }] };
    expect(failure(withElements({ ...n1, values: present('weight', '900.0'), ranked: number }))).toBe('built');
    const instant: RankedValues = { ref: refN1, values: [{ key: 'seen', state: 'present', dataClass: 'dateTime', text: '2026-01-02T03:04:05Z' }] };
    expect(failure(withElements({ ...n1, values: present('seen', '2026-01-02T04:04:05+01:00', 'dateTime'), ranked: instant }))).toBe('built');
    expect(failure(withElements({ ...n1, values: present('seen', '2026-01-02T04:04:06+01:00', 'dateTime'), ranked: instant }))).toMatchObject({ problem: 'conflicting-property' });
  });

  it('refuses two sent values for one key, a masked one among them included', () => {
    const twice = [...(n1.values ?? []), { key: 'weight', text: '(masked)', masked: true, dataClass: 'number' }];
    expect(failure(withElements({ ...n1, values: twice }))).toMatchObject({ problem: 'duplicate-property', key: 'n1', path: 'elements.0.values.1' });
  });
});

describe('every surfaced count is bound to its contract label and the phrase its line wrote', () => {
  const lowerBound: CountLabel = { quality: 'lowerBound', value: 40, scope: 'page' };

  it('refuses an estimated or lower-bound label without a phrase, with an empty one, or with one its line does not hold', () => {
    const estimated: CountLabel = { quality: 'estimated', value: 40, scope: 'members' };
    expect(failure({ ...base, counts: [{ key: 'e1', label: estimated }] })).toMatchObject({ problem: 'missing-phrase', key: 'e1', path: 'counts.0.phrase' });
    expect(failure({ ...base, counts: [{ key: 'e1', label: estimated, phrase: '  ' }] })).toMatchObject({ problem: 'missing-phrase' });
    expect(failure({ ...base, counts: [{ key: 'e1', label: estimated, phrase: 'about forty' }] })).toMatchObject({ problem: 'phrase-not-on-line', key: 'e1' });
  });

  it('refuses a coverage label that needs a phrase and has none, or whose phrase its line does not hold', () => {
    expect(failure(readWith(lowerBound, exactNone, 's1: a read, at least 40 retrieved'))).toMatchObject({ problem: 'missing-phrase', key: 's1', path: 'reads.0.phrases.retrieved' });
    expect(failure(readWith(lowerBound, exactNone, 's1: a read, retrieved some', { retrieved: 'at least 40' }))).toMatchObject({ problem: 'phrase-not-on-line', key: 's1' });
  });

  describe('a zero remainder a line renders no phrase for', () => {
    const lowerZero: CountLabel = { quality: 'lowerBound', value: 0, scope: 'not-retrieved' };
    const estimatedZero: CountLabel = { quality: 'estimated', value: 0, scope: 'not-retrieved' };
    const lowerSome: CountLabel = { quality: 'lowerBound', value: 3, scope: 'not-retrieved' };
    const shown: CountLabel = { quality: 'exact', value: 3, scope: 'page' };
    const unknownLabel: CountLabel = { quality: 'unknown', scope: 'not-retrieved' };
    const readLine = 's1: a read that listed n1 and e1 · 3 shown';
    const omitting = (notRetrieved: CountLabel, phrases: object, record: ReadRecord = listedRead, line = readLine): HostEvidence => ({
      ...withoutCounts,
      reads: [{ record: { ...record, coverage: coverageOf(shown, notRetrieved) }, line, phrases: phrases as HostRead['phrases'] }],
    });

    it('refuses the opt-in anywhere but a source read with a zero lower-bound or estimated remainder and no phrase', () => {
      const at = 'reads.0.phrases.notRetrievedOmitted';
      const misplaced = { problem: 'unexpected-omission', key: 's1', path: at };
      expect(failure(omitting(lowerSome, { notRetrievedOmitted: true }))).toMatchObject(misplaced);
      expect(failure(omitting(exactNone, { notRetrievedOmitted: true }))).toMatchObject(misplaced);
      expect(failure(omitting(unknownLabel, { notRetrievedOmitted: true }))).toMatchObject(misplaced);
      expect(failure(omitting(lowerZero, { notRetrievedOmitted: true, notRetrieved: '≥ 0' }, listedRead, 's1: 3 shown · ≥ 0 not yet retrieved'))).toMatchObject(misplaced);
      expect(failure(omitting(lowerZero, { notRetrievedOmitted: true, notRetrieved: '  ' }))).toMatchObject(misplaced);
      expect(failure(omitting(lowerZero, { notRetrievedOmitted: false }))).toMatchObject(misplaced);
      expect(failure(omitting(lowerZero, { notRetrievedOmitted: true }, { ...coverageRecord, key: 'c2' }, 'c2: coverage, page, 3 retrieved'))).toMatchObject({ problem: 'unexpected-omission', key: 'c2', path: at });
    });

    it('keeps the refusals of the phrase rules when the opt-in is not used', () => {
      expect(failure(omitting(lowerZero, {}))).toMatchObject({ problem: 'missing-phrase', key: 's1', path: 'reads.0.phrases.notRetrieved' });
      expect(failure(omitting(estimatedZero, {}))).toMatchObject({ problem: 'missing-phrase', path: 'reads.0.phrases.notRetrieved' });
      expect(failure(omitting(lowerZero, { notRetrieved: ' ' }))).toMatchObject({ problem: 'missing-phrase' });
      expect(failure(omitting(lowerZero, { notRetrieved: '≥ 0' }))).toMatchObject({ problem: 'phrase-not-on-line', key: 's1' });
    });

    it('gives the retrieved label and a standalone count no way to leave their phrase out', () => {
      const lowerShown: CountLabel = { quality: 'lowerBound', value: 3, scope: 'page' };
      const evidence = (retrieved: CountLabel): HostEvidence => ({ ...withoutCounts, reads: [{ record: { ...listedRead, coverage: coverageOf(retrieved, lowerZero) }, line: readLine, phrases: { notRetrievedOmitted: true } }] });
      expect(failure(evidence(lowerShown))).toMatchObject({ problem: 'missing-phrase', key: 's1', path: 'reads.0.phrases.retrieved' });
      const estimated: CountLabel = { quality: 'estimated', value: 40, scope: 'members' };
      const withUse = { ...evidence(shown), counts: [{ key: 'e1', label: estimated }] };
      expect(failure(withUse)).toMatchObject({ problem: 'missing-phrase', key: 'e1', path: 'counts.0.phrase' });
      expect(failure({ ...withUse, counts: [{ key: 'e1', label: estimated, notRetrievedOmitted: true } as never] })).toMatchObject({ problem: 'missing-phrase', path: 'counts.0.phrase' });
      const untyped = { ...evidence(lowerShown), reads: [{ record: { ...listedRead, coverage: coverageOf(lowerShown, lowerZero) }, line: readLine, phrases: { retrievedOmitted: true } as never }] };
      expect(failure(untyped)).toMatchObject({ problem: 'missing-phrase', path: 'reads.0.phrases.retrieved' });
      // @ts-expect-error the types give the retrieved phrase no omission field
      const noRetrievedField: HostEvidence = { ...evidence(shown), reads: [{ record: listedRead, line: readLine, phrases: { retrievedOmitted: true } }] };
      // @ts-expect-error the types give a standalone count no omission field
      const noCountField: HostEvidence = { ...base, counts: [{ key: 'e1', label: estimated, phraseOmitted: true }] };
      expect(noRetrievedField.text).toBe(base.text);
      expect(noCountField.text).toBe(base.text);
      const twoReads: HostEvidence = {
        ...withoutCounts,
        reads: [
          { record: { ...listedRead, coverage: coverageOf(shown, lowerZero) }, line: readLine, phrases: { notRetrievedOmitted: true } },
          { record: { ...listedRead, key: 's2', coverage: coverageOf(lowerShown, exactNone) }, line: 's2: a read that listed n1 and e1 · 3 shown' },
        ],
      };
      expect(failure(twoReads)).toMatchObject({ problem: 'missing-phrase', key: 's2', path: 'reads.1.phrases.retrieved' });
    });

    it('accepts the opt-in with the label as the host gave it, and records the omission apart from an exact zero', () => {
      for (const label of [lowerZero, estimatedZero]) {
        const text = built(omitting(label, { notRetrievedOmitted: true }));
        expect(text.inexactCounts).toEqual([]);
        expect(text.unknownCountKeys.size).toBe(0);
        expect([...(text.omittedRemainders ?? [])]).toEqual(['s1']);
      }
      expect(built(omitting(exactNone, {})).omittedRemainders).toBeUndefined();
      const mixed = built({ ...omitting(lowerZero, { notRetrievedOmitted: true }), counts: base.counts ?? [] });
      expect(mixed.inexactCounts).toEqual([{ phrase: '~40 (estimated)', value: '40' }]);
    });

    it('leaves every input that does not use the opt-in as it was: the field is absent, not empty', () => {
      expect('omittedRemainders' in built()).toBe(false);
      expect('omittedRemainders' in built(readWith(lowerBound, exactNone, 's1: a read, at least 40 retrieved', { retrieved: 'at least 40' }))).toBe(false);
    });
  });

  it('refuses a phrase that does not carry the value it labels, even when the line holds it', () => {
    const line = 's1: 4 shown (exact) · ≥ 40 not yet retrieved';
    expect(failure(readWith(lowerBound, exactNone, line, { retrieved: 'shown' }))).toMatchObject({ problem: 'phrase-without-value', key: 's1', path: 'reads.0.phrases.retrieved' });
    expect(failure(readWith(lowerBound, exactNone, 's1: 140 shown, 4 held', { retrieved: '140 shown' }))).toMatchObject({ problem: 'phrase-without-value' });
    expect(failure({ ...base, counts: [{ key: 'e1', label: { quality: 'estimated', value: 7, scope: 'members' }, phrase: '~40 (estimated)' }] })).toMatchObject({ problem: 'phrase-without-value', key: 'e1', path: 'counts.0.phrase' });
    expect(built(readWith(lowerBound, exactNone, line, { retrieved: '≥ 40' })).inexactCounts).toEqual([{ phrase: '≥ 40', value: '40' }]);
  });

  it('refuses a phrase that is only the number, and one cut out of a longer number on its line', () => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    expect(failure(readWith(lower400, exactNone, 's1: at least 400 retrieved', { retrieved: '400' }))).toMatchObject({ problem: 'phrase-without-label', key: 's1' });
    const cut = (value: number, line: string, phrase: string): unknown => failure(readWith({ quality: 'estimated', value, scope: 'page' }, exactNone, line, { retrieved: phrase }));
    expect(cut(40, 's1: ~400 (estimated) retrieved', '~40')).toMatchObject({ problem: 'phrase-not-on-line' });
    expect(cut(120, 's1: ~1,200 (estimated) retrieved', '1,20')).toMatchObject({ problem: 'phrase-not-on-line' });
    expect(cut(1, 's1: ~1,200 (estimated) retrieved', '~1')).toMatchObject({ problem: 'phrase-not-on-line' });
    expect(built(readWith({ quality: 'estimated', value: 40, scope: 'page' }, exactNone, 's1: ~40 (estimated).', { retrieved: '~40 (estimated)' })).inexactCounts).toEqual([{ phrase: '~40 (estimated)', value: '40' }]);
  });

  it('refuses a phrase whose number is written with a scale word or in digits of another script, as it did before the engine read those forms', () => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    for (const phrase of ['at least 4 hundred', '≥ ４００', 'at least ٤٠٠']) expect(failure(readWith(lower400, exactNone, `s1: ${phrase} retrieved`, { retrieved: phrase }))).toMatchObject({ problem: 'phrase-without-value', key: 's1' });
  });

  it.each([
    '400 rows', '400;', '(400)', '+400', '400', '400 rows over', '400 (not estimated)', 'no lower bound: 400', '400 under review', '400 up to date', '400 nearly done', '400 around the yard', '400 over 2 days',
    '400, estimate pending', '400 rows, ~ none', 'overall 400', 'aboutness 400', 'a+400', '400 + 3', '约 400', 'ungefähr 400', '~400-500', 'minimum 400', 'maximum 400', '400 at minimum', '≥ 400 or', 'at least or 400', 'not at least 400',
  ])('refuses %s as a label: it is not a sign or a word of the list directly before the number, or a mark directly after it, and nothing else', (phrase) => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    expect(failure(readWith(lower400, exactNone, `s1: ${phrase} retrieved`, { retrieved: phrase }))).toMatchObject({ key: 's1' });
  });

  it.each([['isn’t', 'isn’t at least 400'], ['nor', 'nor at least 400'], ['cannot say', 'cannot say at least 400'], ['not with a colon', 'not: at least 400']])('refuses a label written after %s', (_name, written) => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    expect(failure(readWith(lower400, exactNone, `s1: ${written} retrieved`, { retrieved: 'at least 400' }))).toMatchObject({ problem: 'phrase-without-label' });
  });

  it('takes the same time for a line with a very long run of spaces before the phrase', () => {
    const lower4: CountLabel = { quality: 'estimated', value: 4, scope: 'page' };
    const line = `s1: v: no${' '.repeat(100_000)}x ~4`;
    const started = performance.now();
    expect(built(readWith(lower4, exactNone, line, { retrieved: '~4' })).inexactCounts).toEqual([{ phrase: '~4', value: '4' }]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('refuses a label that the line writes after a negation', () => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    expect(failure(readWith(lower400, exactNone, 's1: not at least 400 retrieved', { retrieved: 'at least 400' }))).toMatchObject({ problem: 'phrase-without-label' });
    expect(failure(readWith(lower400, exactNone, 's1: no ≥ 400 retrieved', { retrieved: '≥ 400' }))).toMatchObject({ problem: 'phrase-without-label' });
    expect(built(readWith(lower400, exactNone, 's1: noted at least 400 retrieved', { retrieved: 'at least 400' })).inexactCounts).toEqual([{ phrase: 'at least 400', value: '400' }]);
  });

  it.each([
    '400+', '≥ 400', '≤ 400', '> 400', '< 400', '~400', '≈ 400', '≳ 400', '⩾ 400', 'at least 400', 'At Least 400', 'at-least 400', 'at most 400', 'about 400', 'approximately 400', 'approx. 400', 'around 400',
    'over 400', 'under 400', 'more than 400', 'fewer than 400', 'less than 400', 'up to 400', 'upwards of 400', 'in excess of 400', 'circa 400', 'c. 400', 'est. 400',
    'an estimated 400', 'estimated 400', 'estimate: 400', 'roughly 400', 'nearly 400', 'almost 400', 'some 400', 'lower bound 400', 'lower-bound 400', '400 (estimated)', '400 (lower bound)',
    '400 or more', '400 or fewer', '400 or less', '≥ 400 (lower bound)', '~400 (estimated)',
  ])('binds %s as a label of the count', (phrase) => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    expect(built(readWith(lower400, exactNone, `n1 | title: "Alpha Crate" | rows: ${phrase}`, { retrieved: phrase })).inexactCounts).toEqual([{ phrase, value: '400' }]);
  });

  it('binds a label written with a Unicode space as the ordinary space a sentence writes', () => {
    const lower400: CountLabel = { quality: 'lowerBound', value: 400, scope: 'page' };
    const checked = built(readWith(lower400, exactNone, 's1: ≥\u00a0400 retrieved', { retrieved: '≥\u00a0400' }));
    expect(checked.inexactCounts).toEqual([{ phrase: '≥ 400', value: '400' }]);
    const thin = built(readWith(lower400, exactNone, 's1: at\u2009least\u2009400 retrieved', { retrieved: 'at least 400' }));
    expect(thin.inexactCounts).toEqual([{ phrase: 'at least 400', value: '400' }]);
  });

  it('reads the number of a phrase as the engine reads numbers: a thousands comma is the same number, a decimal is another', () => {
    const grouped: CountLabel = { quality: 'estimated', value: 1200, scope: 'page' };
    expect(built(readWith(grouped, exactNone, 's1: ~1,200 (estimated) retrieved', { retrieved: '~1,200 (estimated)' })).inexactCounts).toEqual([{ phrase: '~1,200 (estimated)', value: '1200' }]);
    expect(failure(readWith(lowerBound, exactNone, 's1: at least 40.5 retrieved', { retrieved: 'at least 40.5' }))).toMatchObject({ problem: 'phrase-without-value', key: 's1' });
  });

  it('refuses a phrase for a label that needs none, and a count for a line that is not held', () => {
    expect(failure(readWith({ quality: 'exact', value: 40, scope: 'page' }, exactNone, 's1: a read, 40 retrieved', { retrieved: '40' }))).toMatchObject({ problem: 'unexpected-phrase', key: 's1' });
    expect(failure({ ...base, counts: [{ key: 'e9', label: { quality: 'unknown', scope: 'members' } }] })).toMatchObject({ problem: 'unresolved-line', key: 'e9' });
  });

  const statedBare: Sentence = { text: 'The read retrieved 40 links.', cites: ['s1'] };
  const reasonOf = (evidence: HostEvidence, sentence: Sentence = statedBare): string => judgeSentences([sentence], built(evidence)).rejected[0]?.reason ?? 'kept';

  it('judges an exact label: the number on the line stands', () => {
    expect(reasonOf(readWith({ quality: 'exact', value: 40, scope: 'page' }, exactNone, 's1: a read, 40 retrieved'))).toBe('kept');
  });

  it('judges a lower-bound label: a bare number is removed as a count, the phrase as written keeps it', () => {
    const evidence = readWith(lowerBound, exactNone, 's1: a read, at least 40 retrieved', { retrieved: 'at least 40' });
    expect(built(evidence).inexactCounts).toEqual([{ phrase: 'at least 40', value: '40' }]);
    expect(reasonOf(evidence)).toBe('count');
    expect(reasonOf(evidence, { text: 'The read retrieved at least 40 links.', cites: ['s1'] })).toBe('kept');
  });

  it('judges an estimated label: a bare number is removed as a count, the phrase as written keeps it', () => {
    const evidence = readWith({ quality: 'estimated', value: 40, scope: 'page' }, exactNone, 's1: a read, ~40 (estimated) retrieved', { retrieved: '~40 (estimated)' });
    expect(reasonOf(evidence)).toBe('count');
    expect(reasonOf(evidence, { text: 'The read retrieved ~40 (estimated) links.', cites: ['s1'] })).toBe('kept');
  });

  it('judges an unknown label: no number may be stated for it', () => {
    const evidence = readWith({ quality: 'exact', value: 40, scope: 'page' }, { quality: 'unknown', scope: 'not-retrieved' }, 's1: a read, 40 retrieved, the rest is not known');
    expect([...built(evidence).unknownCountKeys]).toEqual(['s1']);
    expect(reasonOf(evidence)).toBe('count');
  });

  it('adds an exact label to nothing, an unknown label of a line to the unknown keys and an inexact one with its phrase', () => {
    const checked = built({ ...base, counts: [{ key: 'e2', label: { quality: 'exact', value: 3, scope: 'input' } }, { key: 'n1', label: { quality: 'unknown', scope: 'members' } }, ...(base.counts ?? [])] });
    expect(checked.inexactCounts).toEqual([{ phrase: '~40 (estimated)', value: '40' }]);
    expect([...checked.unknownCountKeys].sort()).toEqual(['c2', 'n1', 's1']);
  });
});

describe('evidence that is no source read joins the check without coverage', () => {
  const { coverage: _coverage, ...withoutCoverage } = listedRead;
  const note = (overrides: Partial<HostApplicationRead> = {}): HostApplicationRead => ({ key: 's5', line: 's5: a note that listed n1', listed: [refN1], ...overrides });
  const withNotes = (...notes: HostApplicationRead[]): HostEvidence => ({ ...base, applicationReads: notes });

  it('refuses a read record with no coverage, as before', () => {
    const payload = { ...withoutCoverage, key: 's1' } as unknown as ReadRecord;
    expect(failure({ ...base, reads: [{ record: payload, line: 's1: a note that listed n1' }] })).toEqual({ kind: 'contract', issues: [{ code: 'invalid_type', path: 'reads.0.record.coverage' }] });
  });

  it('refuses a key that is not a read key, and one another line already holds', () => {
    expect(failure(withNotes(note({ key: 'c5' })))).toMatchObject({ problem: 'wrong-key-kind', key: 'c5', path: 'applicationReads.0.key' });
    expect(failure(withNotes(note({ key: 'n9' })))).toMatchObject({ problem: 'wrong-key-kind', path: 'applicationReads.0.key' });
    expect(failure(withNotes(note({ key: 's1' })))).toMatchObject({ problem: 'duplicate-key', key: 's1', path: 'applicationReads.0.key' });
    expect(failure(withNotes(note(), note()))).toMatchObject({ problem: 'duplicate-key', key: 's5', path: 'applicationReads.1.key' });
    expect(failure(withNotes(note({ key: 'n1' })))).toMatchObject({ problem: 'wrong-key-kind' });
    expect(failure({ ...base, applicationReads: [note()], typology: [{ key: 's5', line: 's5: x' }] })).toMatchObject({ problem: 'wrong-key-kind', path: 'typology.0.key' });
    expect(failure({ ...base, applicationReads: [note()], descriptions: [{ id: 'm1', key: 's5', line: 's5: x' }] })).toMatchObject({ problem: 'wrong-key-kind', path: 'descriptions.0.key' });
    expect(failure({ ...base, applicationReads: [note({ key: 'e1' })] })).toMatchObject({ problem: 'wrong-key-kind', path: 'applicationReads.0.key' });
  });

  it('refuses a listed reference that matches no element', () => {
    expect(failure(withNotes(note({ listed: [refN1, { ...refN1, stableId: 'missing' }] })))).toMatchObject({ problem: 'unresolved-reference', key: 's5', path: 'applicationReads.0.listed.1' });
  });

  it('indexes the entry as a read line with its listed elements, and makes no coverage or count for it', () => {
    const text = built(withNotes(note({ listed: [refN1, refR1, refN1] })));
    expect(text.lines.get('s5')).toBe('s5: a note that listed n1');
    expect(text.keys.has('s5')).toBe(true);
    expect(text.readKeys?.has('s5')).toBe(true);
    expect(text.readElements?.get('s5')).toEqual(['n1', 'e1']);
    expect(text.inexactCounts).toEqual(built().inexactCounts);
    expect(text.unknownCountKeys).toEqual(built().unknownCountKeys);
    expect('omittedRemainders' in text).toBe(false);
  });

  it('leaves evidence without applicationReads as it was, and sentenceOf unchanged', () => {
    const noted = withNotes(note());
    const plain = built();
    expect([...(plain.readKeys ?? [])].sort()).toEqual(['c2', 's1', 't1']);
    expect([...(plain.readElements?.keys() ?? [])]).toEqual(['s1']);
    expect([...(built(noted).readElements?.keys() ?? [])].sort()).toEqual(['s1', 's5']);
    const cited = { citations: [{ kind: 'read' as const, key: 's5' }], reads: [] };
    expect(sentenceOf('x', cited as unknown as SentenceCitations, noted)).toMatchObject({ ok: false, failure: { kind: 'contract', issues: [{ code: 'unknown-read' }] } });
  });
});

describe('the remainder of every read is carried on the checked text', () => {
  const lowerZero: CountLabel = { quality: 'lowerBound', value: 0, scope: 'not-retrieved' };
  const unknownLabel: CountLabel = { quality: 'unknown', scope: 'not-retrieved' };
  const shown: CountLabel = { quality: 'exact', value: 3, scope: 'page' };
  const withRemainder = (notRetrieved: CountLabel, phrases?: object, readLine = 's1: a read that listed n1 and e1 · 3 shown'): HostEvidence => ({
    ...withoutCounts,
    reads: [{ record: { ...listedRead, coverage: coverageOf(shown, notRetrieved) }, line: readLine, ...(phrases === undefined ? {} : { phrases: phrases as HostRead['phrases'] }) }],
  });

  it('holds no entry for an application read, a standalone count, an element, a typology line or a description', () => {
    const text = built({ ...base, applicationReads: [{ key: 's5', line: 's5: a note', listed: [refN1] }] });
    expect([...(text.remainders?.keys() ?? [])].sort()).toEqual(['c2', 's1']);
  });

  it('holds the quality, value and scope of every source read and coverage line as the record gave them', () => {
    const estimated: CountLabel = { quality: 'estimated', value: 40, scope: 'not-retrieved' };
    const lower: CountLabel = { quality: 'lowerBound', value: 40, scope: 'not-retrieved' };
    const exact: CountLabel = { quality: 'exact', value: 5, scope: 'not-retrieved' };
    expect(built(withRemainder(exact)).remainders?.get('s1')).toEqual({ quality: 'exact', value: 5, scope: 'not-retrieved' });
    expect(built(withRemainder(lower, { notRetrieved: '≥ 40' }, 's1: 3 shown · ≥ 40 not yet retrieved')).remainders?.get('s1')).toEqual({ quality: 'lowerBound', value: 40, scope: 'not-retrieved' });
    expect(built(withRemainder(estimated, { notRetrieved: '~40' }, 's1: 3 shown · ~40 not yet retrieved')).remainders?.get('s1')).toEqual({ quality: 'estimated', value: 40, scope: 'not-retrieved' });
    expect(built(withRemainder(unknownLabel)).remainders?.get('s1')).toEqual({ quality: 'unknown', scope: 'not-retrieved' });
    expect(built(withRemainder({ quality: 'exact', value: 0, scope: 'not-retrieved' }, undefined, 's1: 3 shown')).remainders?.get('s1')).toEqual({ quality: 'exact', value: 0, scope: 'not-retrieved' });
  });

  it('marks the read that omits its remainder, keeping the host label, and no other', () => {
    const omitted = built(withRemainder(lowerZero, { notRetrievedOmitted: true }, 's1: 3 shown'));
    expect(omitted.remainders?.get('s1')).toEqual({ quality: 'lowerBound', value: 0, scope: 'not-retrieved', omitted: true });
    expect(built().remainders?.get('s1')).not.toHaveProperty('omitted');
  });

  it('holds an empty map for evidence with no read, so that the rule runs and finds none', () => {
    const { reads: _reads, ...noReads } = base;
    expect(built(noReads).remainders).toEqual(new Map());
  });
});

describe('sentenceOf', () => {
  const failed = (value: SentenceCitations): unknown => {
    const result = sentenceOf('A statement.', value, base);
    return result.ok ? result.value : result.failure;
  };

  it('fails with the contract code and the path of the sentence', () => {
    expect(failed(readsFixture('semantic-invalid/unknown-read__no-record'))).toEqual({ kind: 'contract', issues: [{ code: 'unknown-read', path: 'citations.0.key' }] });
    expect(failed(readsFixture('semantic-invalid/unknown-coverage__no-record'))).toEqual({ kind: 'contract', issues: [{ code: 'unknown-coverage', path: 'citations.0.key' }] });
    expect(failed(readsFixture('semantic-invalid/unlisted-element__read-does-not-list-it'))).toEqual({ kind: 'contract', issues: [{ code: 'unlisted-element', path: 'citations.1.ref' }] });
    expect(failed(readsFixture('semantic-invalid/unknown-read__key-is-a-coverage-record'))).toEqual({ kind: 'contract', issues: [{ code: 'unknown-read', path: 'citations.0.key' }] });
  });

  it('refuses a malformed sentence input before anything else', () => {
    expect(failed({ citations: [], reads: 3 } as unknown as SentenceCitations)).toMatchObject({ kind: 'contract' });
  });

  it('fails with an explicit error for a valid description id or element reference that resolves to no line', () => {
    const description = sentenceOf('x', { citations: [{ kind: 'description', id: 'm7' }], reads: [] }, base);
    expect(description).toEqual({ ok: false, failure: { kind: 'adapter', problem: 'unresolved-description', key: 'm7', path: 'citations.0.id' } });
    const element = sentenceOf('x', { citations: [{ kind: 'element', ref: { sourceId: 's1', entityType: 'node-a', stableId: 'nope' } }], reads: [] }, base);
    expect(element).toMatchObject({ ok: false, failure: { kind: 'adapter', problem: 'unresolved-reference', path: 'citations.0.ref' } });
  });

  it('gives each read, coverage, description and element citation the key of its own line', () => {
    expect(sentenceOf('x', readsFixture('valid/read-lists-element'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['s1', 'n1'] } });
    expect(sentenceOf('x', readsFixture('valid/coverage-only'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['c2'] } });
    expect(sentenceOf('x', readsFixture('valid/description-only'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['m1'] } });
    expect(sentenceOf('x', readsFixture('valid/edge-citation'), base)).toEqual({ ok: true, value: { text: 'x', cites: ['s1', 'e1'] } });
  });

  it('takes the records of the host evidence as the only authority: a copy in the citations that lists another element does not widen the read', () => {
    const copy: ReadRecord = { kind: 'read', key: 's1', listed: [refN5], coverage: listedRead.coverage };
    const widened: SentenceCitations = { citations: [{ kind: 'read', key: 's1' }, { kind: 'element', ref: refN5 }], reads: [copy] };
    expect(sentenceOf('x', widened, base)).toEqual({ ok: false, failure: { kind: 'contract', issues: [{ code: 'unlisted-element', path: 'citations.1.ref' }] } });
    const direct: Sentence = { text: 'Beta Crate is a widget.', cites: ['s1', 'n2'] };
    expect(judgeSentences([direct], built()).kept).toHaveLength(1);
  });
});

describe('what checkedTextOf builds', () => {
  it('holds data only: it survives a structured clone', () => {
    const checked = built();
    expect(structuredClone(checked)).toEqual(checked);
  });

  it('keeps the text sent apart from the exact keys and the sent values', () => {
    const checked = built(withElements({ ...n1, values: present('weight', '900.0') }));
    expect(checked.text).toBe(base.text);
    expect(checked.elementValues?.get('n1')).toEqual([{ key: 'weight', text: '900.0', masked: false }]);
    expect(checked.rankedValues?.get('n1')).toEqual([{ key: 'weight', dataClass: 'number', value: '900' }]);
  });

  it('converts only present ordered values, and keeps key and class of the others', () => {
    const { values: _values, ...noValues } = n1;
    const checked = built(withElements({
      ...noValues,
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

  it('resolves a read to its element keys and holds every line kind', () => {
    const checked = built();
    expect(checked.readElements?.get('s1')).toEqual(['n1', 'e1']);
    expect([...(checked.readKeys ?? [])].sort()).toEqual(['c2', 's1', 't1']);
    expect([...(checked.descriptionKeys ?? [])]).toEqual(['m1']);
    expect([...checked.keys.keys()].sort()).toEqual(['c2', 'e1', 'e2', 'm1', 'n1', 'n2', 's1', 't1']);
    expect(checked.elementEnds?.get('n1')).toEqual([['node-a', 'n1']]);
    expect(checked.elementTypes?.get('e1')).toBe('relationship rel-a');
  });
});

describe('a round trip from the contracts fixtures to a judged answer', () => {
  const judged = (value: SentenceCitations, text: string): ReturnType<typeof judgeSentences> => {
    const sentence = sentenceOf(text, value, base);
    if (!sentence.ok) throw new Error(JSON.stringify(sentence.failure));
    return judgeSentences([sentence.value], built());
  };

  it('keeps the coverage-only fixture sentence, and removes a number stated for the unknown count it cites', () => {
    expect(judged(readsFixture('valid/coverage-only'), 'The coverage line covers the page.').kept).toHaveLength(1);
    expect(judged(readsFixture('valid/coverage-only'), 'The coverage line covers 2 links.').rejected[0]?.reason).toBe('count');
  });

  it('keeps a sentence that cites a read and an element it listed, and one that cites an edge', () => {
    expect(judged(readsFixture('valid/read-lists-element'), 'Alpha Crate is a widget.').kept).toHaveLength(1);
    expect(judged(readsFixture('valid/edge-citation'), 'The link is a rel-a link.').kept).toHaveLength(1);
  });

  it('keeps a sentence that cites an approved description', () => {
    expect(judged(readsFixture('valid/description-only'), 'A widget is a crate of goods.').kept).toHaveLength(1);
  });
});

const remainderOf = (record: ReadRecord): Remainder => {
  const label = record.coverage.notRetrieved;
  return label.quality === 'unknown' ? { quality: 'unknown', scope: label.scope } : { quality: label.quality, value: label.value, scope: label.scope };
};
const directBase = (): CheckedText => {
  const lines = new Map<string, string>([['n1', n1.line], ['n2', n2.line], ['e1', e1.line], ['e2', e2.line], ['s1', 's1: a read that listed n1 and e1'], ['c2', 'c2: coverage, page, 2 retrieved'], ['t1', 't1: entity type widget'], ['m1', 'm1: entity type widget: "a crate of goods"']]);
  const ranked = (key: string, value: string): RankedProperty[] => [{ key, dataClass: 'number', value }];
  return {
    text: base.text,
    keys: new Map([...lines.keys()].map((key) => [key, true])),
    lines,
    inexactCounts: [{ phrase: '~40 (estimated)', value: '40' }],
    unknownCountKeys: new Set(['s1', 'c2']),
    readKeys: new Set(['s1', 'c2', 't1']),
    descriptionKeys: new Set(['m1']),
    elementTypes: new Map([['n1', 'entity widget'], ['n2', 'entity widget'], ['e1', 'relationship rel-a'], ['e2', 'relationship rel-a']]),
    knownWords: ['crate'],
    elementNames: new Map([['n1', ['Alpha Crate', 'n1x']], ['n2', ['Beta Crate', 'n5x']], ['e1', []], ['e2', []]]),
    propertyKeys: new Map([['n1', ['weight']], ['n2', ['weight']], ['e1', ['span']], ['e2', ['span']]]),
    readElements: new Map([['s1', ['n1', 'e1']]]),
    elementEnds: new Map([['n1', [['node-a', 'n1']]], ['n2', [['node-a', 'n5']]], ['e1', [['node-a', 'n1'], ['node-b', 'n9']]], ['e2', [['node-a', 'n5'], ['node-b', 'n9']]]]),
    rankedValues: new Map([['n1', ranked('weight', '900')], ['n2', ranked('weight', '1200')], ['e1', ranked('span', '4')], ['e2', ranked('span', '9')]]),
    elementValues: new Map([['n1', [{ key: 'weight', text: '900', masked: false }]], ['n2', [{ key: 'weight', text: '1200', masked: false }]], ['e1', [{ key: 'span', text: '4', masked: false }]], ['e2', [{ key: 'span', text: '9', masked: false }]]]),
    remainders: new Map([['s1', remainderOf(listedRead)], ['c2', remainderOf(coverageRecord)]]),
  };
};

/** The two judgements and their removal notes must be the same, and the reason is the one the case promises. */
function expectParity(sentence: Sentence, direct: CheckedText, adapted: CheckedText, reason: string): void {
  const first = judgeSentences([sentence], direct);
  const second = judgeSentences([sentence], adapted);
  expect(second).toEqual(first);
  expect(removalNoteOf(second.rejected)).toBe(removalNoteOf(first.rejected));
  expect(first.rejected[0]?.reason ?? 'kept').toBe(reason);
}

describe('judging with a CheckedText built directly and one built by checkedTextOf', () => {
  it('builds the same data', () => {
    expect(built()).toEqual(directBase());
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
    { name: 'a true ranking', sentence: { text: 'Beta Crate has the highest weight.', cites: ['n1', 'n2'] }, reason: 'kept' },
  ];

  it.each(cases)('is identical for $name, removal notes included', ({ sentence, reason }) => {
    expectParity(sentence, directBase(), built(), reason);
  });

  it('is identical for a ranking over relationships, end to end', () => {
    const right: Sentence = { text: 'The rel-a link with the highest span has span 9.', cites: ['e1', 'e2'] };
    const wrong: Sentence = { text: 'The rel-a link with the highest span has span 4.', cites: ['e1', 'e2'] };
    const outcome = (sentence: Sentence): string => judgeSentences([sentence], built()).rejected[0]?.reason ?? 'kept';
    expectParity(right, directBase(), built(), outcome(right));
    expectParity(wrong, directBase(), built(), outcome(wrong));
    expect(outcome(right)).toBe('kept');
    expect(outcome(wrong)).toBe('comparison');
  });

  describe('a ranking over a key with an unavailable neighbour', () => {
    const sentence: Sentence = { text: 'Beta Crate has the highest weight.', cites: ['n1', 'n2'] };
    const unavailable = (key: string): HostRankedProperty[] => [{ key, state: 'unavailable' }];
    const withNeighbour = (ownKey: string, neighbour: string): { adapted: CheckedText; direct: CheckedText } => {
      const rename = (element: HostElement): HostElement => ({
        ...element,
        values: element.values?.map((value) => ({ ...value, key: ownKey })),
        ranked: { ref: element.ref as typeof refN1, values: element.ranked?.values.map((value) => ({ ...value, key: ownKey })) ?? [] },
        ...(element.key === 'n2' ? { properties: unavailable(neighbour) } : {}),
      });
      const adapted = built(withElements(rename(n1), rename(n2)));
      const by = directBase();
      const direct: CheckedText = {
        ...by,
        propertyKeys: new Map([...(by.propertyKeys ?? [])].map(([key, keys]) => [key, key === 'n1' || key === 'n2' ? [ownKey] : keys])),
        elementValues: new Map([...(by.elementValues ?? [])].map(([key, values]) => [key, key === 'n1' || key === 'n2' ? values.map((value) => ({ ...value, key: ownKey })) : values])),
        rankedValues: new Map([...(by.rankedValues ?? [])].map(([key, values]) => [key, key === 'n1' || key === 'n2' ? [...values.map((value) => ({ ...value, key: ownKey })), ...(key === 'n2' ? [{ key: neighbour, dataClass: 'unavailable' }] : [])] : values])),
      };
      return { adapted, direct };
    };

    it('still ranks when the property is named by its exact key', () => {
      const { adapted, direct } = withNeighbour('weight', 'weightNote');
      expectParity(sentence, direct, adapted, 'kept');
    });

    it('does not rank when the words a sentence uses begin two keys', () => {
      const { adapted, direct } = withNeighbour('weightKg', 'weightLb');
      expectParity(sentence, direct, adapted, 'comparison');
    });
  });
});

describe('what the adapter preserves of a direct input', () => {
  it('keeps a masked value out of a ranking, as the direct input does', () => {
    const masked: HostElement = {
      ...n2,
      values: [{ key: 'weight', text: '(masked)', masked: true, dataClass: 'number' }],
      ranked: { ref: refN5, values: [{ key: 'weight', state: 'masked' }] },
      properties: [{ key: 'weight', state: 'masked', dataClass: 'number' }],
    };
    const by = directBase();
    const direct: CheckedText = {
      ...by,
      elementValues: new Map([...(by.elementValues ?? [])].map(([key, values]) => [key, key === 'n2' ? [{ key: 'weight', text: '(masked)', masked: true }] : values])),
      rankedValues: new Map([...(by.rankedValues ?? [])].map(([key, values]) => [key, key === 'n2' ? [{ key: 'weight', dataClass: 'number' }] : values])),
    };
    expectParity({ text: 'Beta Crate has the highest weight.', cites: ['n1', 'n2'] }, direct, built(withElements(n1, masked, e1, e2)), 'comparison');
  });

  it('builds no ranked-value map when none was given, so a recognised range is judged as the direct input without the map is', () => {
    const plain = (element: HostElement): HostElement => {
      const { ranked: _ranked, properties: _properties, ...rest } = element;
      return rest;
    };
    const adapted = built(withElements(plain(n1), plain(n2), plain(e1), plain(e2)));
    expect(adapted.rankedValues).toBeUndefined();
    const { rankedValues: _map, ...rest } = directBase();
    const sentence: Sentence = { text: 'The crates range from 900 to 1200.', cites: ['n1', 'n2'] };
    expectParity(sentence, rest, adapted, 'comparison');
    expectParity(sentence, directBase(), built(), 'kept');
  });

  it('holds the title among the sent values and keeps it out of the property keys', () => {
    const titled = (element: HostElement, title: string): HostElement => ({ ...element, title });
    const adapted = built(withElements(titled(n1, 'Alpha Crate'), titled(n2, 'Beta Crate')));
    const by = directBase();
    const direct: CheckedText = {
      ...by,
      elementValues: new Map([...(by.elementValues ?? [])].map(([key, values]) => [key, key === 'n1' || key === 'n2' ? [{ key: '(title)', text: key === 'n1' ? 'Alpha Crate' : 'Beta Crate', masked: false }, ...values] : values])),
    };
    expect(adapted.propertyKeys?.get('n1')).toEqual(['weight']);
    expect(adapted.elementValues?.get('n1')?.[0]).toEqual({ key: '(title)', text: 'Alpha Crate', masked: false });
    const adaptedWholeBase = { ...directBase(), elementValues: direct.elementValues };
    expect({ ...adapted, rankedValues: undefined, readElements: undefined }).toMatchObject({ propertyKeys: adaptedWholeBase.propertyKeys });
    expectParity({ text: 'Alpha Crate and Beta Crate differ in weight.', cites: ['n1', 'n2'] }, { ...direct, elementTypes: by.elementTypes }, { ...adapted, readElements: by.readElements }, judgeSentences([{ text: 'Alpha Crate and Beta Crate differ in weight.', cites: ['n1', 'n2'] }], direct).rejected[0]?.reason ?? 'kept');
  });
});

describe('a sentence that cites a read line and an element that read did not list', () => {
  const sentence: Sentence = { text: 'Beta Crate is a widget.', cites: ['s1', 'n2'] };

  it('is kept on the direct path, as the engine keeps it', () => {
    expect(judgeSentences([sentence], built()).kept).toHaveLength(1);
    expect(judgeSentences([sentence], directBase()).kept).toHaveLength(1);
  });

  it('is refused with unlisted-element when its structured citations go through sentenceOf', () => {
    const structured = readsFixture('semantic-invalid/unlisted-element__read-does-not-list-it');
    expect(sentenceOf(sentence.text, structured, base)).toEqual({ ok: false, failure: { kind: 'contract', issues: [{ code: 'unlisted-element', path: 'citations.1.ref' }] } });
  });
});
