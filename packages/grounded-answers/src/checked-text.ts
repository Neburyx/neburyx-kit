import { checkReadRecord, parseCountLabel, parseRankedValues, parseSentenceCitations, parseWith, readRecordSchema, sentenceCitationsSchema } from '@neburyx-kit/contracts';
import type { ContractIssue, CountLabel, ElementRef, EvidenceRef, RankedValues, ReadRecord, SentenceCitations } from '@neburyx-kit/contracts';
import { plainNumbersIn } from './numbers.ts';
import { decimalKey, ORDERED_CLASSES, temporalKey, TIME_CLASSES } from './ordered.ts';
import type { CheckedText, EntityEnd, LineCount, RankedProperty, ReadPart, Remainder, ScopeWords, Sentence } from './types.ts';

/** The key under which the title an element line sent is held among its sent values; it is no property key. */
export const TITLE_VALUE_KEY = '(title)';

/** One property value as its line sent it: the text as written (a masked value is its mask), whether it was masked, its key and its data class. */
export interface HostSentValue {
  readonly key: string;
  readonly text: string;
  readonly masked: boolean;
  readonly dataClass: string;
}

/**
 * A property a ranking may name, already redacted by the host. A present value carries its data class and canonical text; a masked or unavailable one
 * carries no text, and may carry the class the host chose to show for it. The contracts' ranked values fit this shape.
 */
export type HostRankedProperty =
  | { readonly key: string; readonly state: 'present'; readonly dataClass: string; readonly text: string }
  | { readonly key: string; readonly state: 'masked' | 'unavailable'; readonly dataClass?: string };

/** One element line of the text sent: an entity (its reference has no `form`) or a relationship (its reference has a `form`). */
export interface HostElement {
  /** The exact key of the line: `n`, `e` or `r` and a number. */
  readonly key: string;
  readonly line: string;
  readonly ref: ElementRef | EvidenceRef;
  /** The entity type or the relationship type, as the engine names it. */
  readonly type: string;
  /** The titles and ids the line sent for this element. */
  readonly names: readonly string[];
  /** The title the line sent, held among the sent values apart from the property keys. */
  readonly title?: string;
  /** The entities a relationship joins. An entity is its own end when none are given. */
  readonly ends?: readonly EntityEnd[];
  /** The property values the line sent. */
  readonly values?: readonly HostSentValue[];
  /** The contracts' ranked values of an entity: their reference must be this element's. */
  readonly ranked?: RankedValues;
  /** Host-supplied ranked properties (the only source for a relationship), and the class of a masked property or a Boolean comparison property. */
  readonly properties?: readonly HostRankedProperty[];
}

/** The phrases a line wrote for the two count labels of its coverage; a phrase is required for a label that is `estimated` or `lowerBound`. */
export interface HostCoveragePhrases {
  readonly retrieved?: string;
  readonly notRetrieved?: string;
  /** A source read whose `notRetrieved` count is zero and `lowerBound` or `estimated` may state that its line renders no phrase for it; no `notRetrieved` phrase is then given, and the checked text records the key in `omittedRemainders`. */
  readonly notRetrievedOmitted?: true;
}

/** A read line (key `s` and a number) or a coverage line (key `c` and a number), joined to its record by the record's own key. */
export interface HostRead {
  readonly record: ReadRecord;
  readonly line: string;
  readonly phrases?: HostCoveragePhrases;
  /** The parts of what the read examined, each with how far; a statement of absence that cites the line must name a part examined in full. */
  readonly parts?: readonly ReadPart[];
}

/** A line that is no source read (for example notes the host holds): its key (`s` and a number), the line and the elements it listed. It carries no coverage and no count. */
export interface HostApplicationRead {
  readonly key: string;
  readonly line: string;
  readonly listed: readonly (ElementRef | EvidenceRef)[];
  /** The parts of what the line's work examined (for an analysis, each part of its result), each with how far; a statement of absence that cites the line must name a part examined in full. */
  readonly parts?: readonly ReadPart[];
}

/** A typology line the host supplies, with no read or coverage record. */
export interface HostTypology {
  readonly key: string;
  readonly line: string;
}

/** An approved description and the line that carries it. */
export interface HostDescription {
  readonly id: string;
  readonly key: string;
  readonly line: string;
}

/** The count label of one line, and the phrase the line wrote for it (required for an `estimated` or `lowerBound` label, and found on the line). */
export interface HostCount {
  readonly key: string;
  readonly label: CountLabel;
  readonly phrase?: string;
}

export interface HostEvidence {
  /** The text actually sent. */
  readonly text: string;
  readonly elements: readonly HostElement[];
  readonly reads?: readonly HostRead[];
  readonly applicationReads?: readonly HostApplicationRead[];
  readonly typology?: readonly HostTypology[];
  readonly descriptions?: readonly HostDescription[];
  readonly counts?: readonly HostCount[];
  readonly knownWords?: readonly string[];
}

/** What the contracts refused: their codes and the paths of the evidence they refused (a path begins with the place in the host evidence). */
export interface ContractFailure {
  readonly kind: 'contract';
  readonly issues: readonly ContractIssue[];
}

export type AdapterProblem =
  | 'duplicate-key'
  | 'wrong-key-kind'
  | 'ambiguous-reference'
  | 'unresolved-reference'
  | 'ambiguous-description'
  | 'unresolved-description'
  | 'unresolved-line'
  | 'missing-phrase'
  | 'unexpected-phrase'
  | 'unexpected-omission'
  | 'phrase-not-on-line'
  | 'phrase-without-value'
  | 'phrase-without-label'
  | 'ranked-ref-mismatch'
  | 'duplicate-property'
  | 'conflicting-property'
  /** A part with an empty name, a name given twice on one line, or a value of `examined` that is not `full`, `partial` or `none`. */
  | 'invalid-part'
  /** Words of scope with a phrase that is empty or not text, or a list that is not one. */
  | 'invalid-scope-words'
  /** No longer returned: an ordered value that does not read is kept by its key and class with no order. The member stays so that a caller's exhaustive check still compiles. */
  | 'unreadable-ordered-value';

/** A problem the contracts do not express: it names the problem, the key (or id) it is about and the place in the evidence. */
export interface AdapterFailure {
  readonly kind: 'adapter';
  readonly problem: AdapterProblem;
  readonly key: string;
  readonly path: string;
}

export type CheckedTextFailure = ContractFailure | AdapterFailure;
export type CheckedTextResult = { readonly ok: true; readonly value: CheckedText } | { readonly ok: false; readonly failure: CheckedTextFailure };
export type SentenceResult = { readonly ok: true; readonly value: Sentence } | { readonly ok: false; readonly failure: CheckedTextFailure };

class Refusal extends Error {
  readonly failure: CheckedTextFailure;
  constructor(failure: CheckedTextFailure) {
    super(failure.kind === 'adapter' ? failure.problem : 'contract');
    this.failure = failure;
  }
}

const refuse = (problem: AdapterProblem, key: string, path: string): never => {
  throw new Refusal({ kind: 'adapter', problem, key, path });
};

const forward = (issues: readonly ContractIssue[], prefix: string): never => {
  throw new Refusal({ kind: 'contract', issues: issues.map((issue) => ({ code: issue.code, path: prefix === '' ? issue.path : issue.path === '' ? prefix : `${prefix}.${issue.path}` })) });
};

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([first], [second]) => (first < second ? -1 : first > second ? 1 : 0)).map(([key, item]) => [key, sorted(item)]));
}

/** A reference as one text, whatever the order its fields were written in. */
const refText = (ref: unknown): string => JSON.stringify(sorted(ref));

const ELEMENT_KEY = /^[ner]\d+$/u;
const READ_KEY = /^s\d+$/u;
const COVERAGE_KEY = /^c\d+$/u;
const TYPOLOGY_KEY = /^t\d+$/u;
const DESCRIPTION_KEY = /^m\d+$/u;

/** Every line of the text by the kind of line it is, with the joins the adapter needs. */
interface LineIndex {
  readonly lines: Map<string, string>;
  readonly elementByRef: Map<string, string>;
  readonly readKeys: Set<string>;
  readonly coverageKeys: Set<string>;
  readonly typologyKeys: Set<string>;
  readonly descriptionByKey: Map<string, string>;
  readonly descriptionById: Map<string, string>;
}

/** A read record as the contracts see it: the schema first, then the rules a schema cannot state. */
function checkRecord(record: ReadRecord, path: string): void {
  const parsed = parseWith(readRecordSchema, record);
  if (!parsed.ok) return forward(parsed.issues, path);
  const issues = checkReadRecord(parsed.value);
  if (issues.length > 0) forward(issues, path);
}

function indexLines(evidence: HostEvidence): LineIndex {
  const index: LineIndex = { lines: new Map(), elementByRef: new Map(), readKeys: new Set(), coverageKeys: new Set(), typologyKeys: new Set(), descriptionByKey: new Map(), descriptionById: new Map() };
  const add = (key: string, line: string, pattern: RegExp, path: string): void => {
    if (!pattern.test(key)) refuse('wrong-key-kind', key, path);
    if (index.lines.has(key)) refuse('duplicate-key', key, path);
    index.lines.set(key, line);
  };
  (evidence.reads ?? []).forEach((read, position) => {
    const path = `reads.${position}`;
    checkRecord(read.record, `${path}.record`);
    add(read.record.key, read.line, read.record.kind === 'read' ? READ_KEY : COVERAGE_KEY, `${path}.record.key`);
    (read.record.kind === 'read' ? index.readKeys : index.coverageKeys).add(read.record.key);
  });
  (evidence.applicationReads ?? []).forEach((read, position) => {
    add(read.key, read.line, READ_KEY, `applicationReads.${position}.key`);
    index.readKeys.add(read.key);
  });
  evidence.elements.forEach((element, position) => {
    const path = `elements.${position}`;
    add(element.key, element.line, ELEMENT_KEY, `${path}.key`);
    const at = refText(element.ref);
    if (index.elementByRef.has(at)) refuse('ambiguous-reference', element.key, `${path}.ref`);
    index.elementByRef.set(at, element.key);
  });
  (evidence.typology ?? []).forEach((typology, position) => {
    add(typology.key, typology.line, TYPOLOGY_KEY, `typology.${position}.key`);
    index.typologyKeys.add(typology.key);
  });
  (evidence.descriptions ?? []).forEach((description, position) => {
    const path = `descriptions.${position}`;
    add(description.key, description.line, DESCRIPTION_KEY, `${path}.key`);
    if (index.descriptionById.has(description.id)) refuse('ambiguous-description', description.id, `${path}.id`);
    index.descriptionById.set(description.id, description.key);
    index.descriptionByKey.set(description.key, description.id);
  });
  return index;
}

const orderedKeyOf = (dataClass: string, text: string): string | undefined => (dataClass === 'number' ? decimalKey(text) : temporalKey(dataClass, text));

/** Whether a ranked property and the value its line sent tell the same story about the mask, the presence, the class and the value; an ordered value is compared by its canonical key, so `900.0` and `900` agree, and an ordered value that reads in neither place agrees when both wrote the same text. */
function agreesWithSent(property: HostRankedProperty, sent: HostSentValue | undefined): boolean {
  if (sent === undefined) return true;
  if (property.state !== 'present') return property.state === 'masked' && sent.masked;
  if (sent.masked || sent.dataClass !== property.dataClass) return false;
  if (!ORDERED_CLASSES.has(property.dataClass) && !TIME_CLASSES.has(property.dataClass)) return sent.text === property.text;
  const shown = orderedKeyOf(sent.dataClass, sent.text);
  const held = orderedKeyOf(property.dataClass, property.text);
  if (shown === undefined && held === undefined) return sent.text === property.text;
  return shown !== undefined && shown === held;
}

/** A key the line sent two values for cannot be told apart in a ranking or a sameness statement: it is refused. */
function checkSentValues(element: HostElement, path: string): void {
  const seen = new Set<string>();
  (element.values ?? []).forEach((value, position) => {
    if (seen.has(value.key)) refuse('duplicate-property', element.key, `${path}.values.${position}`);
    seen.add(value.key);
  });
}

/** The ranked properties of one element: only a present, ordered value that reads becomes the engine's comparison key; the key and class of every other property are kept, an ordered value that does not read included, with no order. */
function rankedPropertiesOf(element: HostElement, path: string): RankedProperty[] {
  checkSentValues(element, path);
  const properties: RankedProperty[] = [];
  const convert = (value: HostRankedProperty, at: string): RankedProperty => {
    if (!agreesWithSent(value, element.values?.find((sent) => sent.key === value.key))) return refuse('conflicting-property', element.key, at);
    if (value.state !== 'present') return { key: value.key, dataClass: value.dataClass ?? value.state };
    if (!ORDERED_CLASSES.has(value.dataClass) && !TIME_CLASSES.has(value.dataClass)) return { key: value.key, dataClass: value.dataClass };
    const key = orderedKeyOf(value.dataClass, value.text);
    return key === undefined ? { key: value.key, dataClass: value.dataClass } : { key: value.key, dataClass: value.dataClass, value: key };
  };
  if (element.ranked !== undefined) {
    const parsed = parseRankedValues(element.ranked);
    if (!parsed.ok) forward(parsed.issues, `${path}.ranked`);
    if (refText(element.ranked.ref) !== refText(element.ref)) refuse('ranked-ref-mismatch', element.key, `${path}.ranked.ref`);
    element.ranked.values.forEach((value, position) => properties.push(convert(value, `${path}.ranked.values.${position}`)));
  }
  (element.properties ?? []).forEach((value, position) => {
    const at = `${path}.properties.${position}`;
    const existing = properties.findIndex((property) => property.key === value.key);
    if (existing < 0) return void properties.push(convert(value, at));
    const contractValue = element.ranked?.values.find((ranked) => ranked.key === value.key);
    if (contractValue === undefined || contractValue.state === 'present' || value.state === 'present') return refuse('duplicate-property', element.key, at);
    if (value.dataClass !== undefined) properties[existing] = { key: value.key, dataClass: value.dataClass };
  });
  return properties;
}

/** The counts the lines surfaced, each bound to its contract label: an inexact one with the phrase its line wrote, an unknown one by the key of its line. */
/** Whether the phrase is written at that place of the line as it is, not cut out of a longer number: no digit, and no separator that goes on into a digit, touches either end of it. */
function standsWholeAt(line: string, phrase: string, at: number): boolean {
  const before = line.slice(0, at);
  const after = line.slice(at + phrase.length);
  const cutBefore = /^\d/u.test(phrase) && /\d[,.]?$/u.test(before);
  const cutAfter = /\d$/u.test(phrase) && /^[,.]?\d/u.test(after);
  return !cutBefore && !cutAfter;
}

function standsWhole(line: string, phrase: string): boolean {
  for (let at = line.indexOf(phrase); at !== -1; at = line.indexOf(phrase, at + 1)) if (standsWholeAt(line, phrase, at)) return true;
  return false;
}

const LABEL_SIGN = '[≥≤><~≈≳⩾⩽]';
const LABEL_WORD = '(?:at least|at-least|at most|at-most|about|approximately|approx\\.?|around|over|under|more than|fewer than|less than|up to|upwards of|in excess of|circa|c\\.|est\\.|an estimated|estimated|estimate:?|roughly|nearly|almost|some|lower bound|lower-bound|upper bound|upper-bound)';
const LABEL_AFTER = '(?:\\+|\\s\\((?:estimated|lower bound)\\)|\\s(?:or more|or fewer|or less))';
/** The one form of the phrase of an inexact count: a sign or a word of the lists directly before the number, or a plus, `(estimated)`, `(lower bound)`, `or more`, `or fewer` or `or less` directly after it, or both, and nothing else. */
const LABELLED_COUNT = new RegExp(`^(${LABEL_SIGN}\\s?|${LABEL_WORD}\\s+)?(\\d[\\d,]*(?:\\.\\d+)?)(${LABEL_AFTER})?$`, 'iu');
const NEGATION_BEFORE = /(?:^|[\s(,;:])(?:not|no|never|without|non|nor|isn['’]t|aren['’]t|cannot say)$/iu;
const NEGATION_WINDOW = 40;

/** Whether the line writes a negation just before the place: only the last characters before it are read, so the work does not grow with the length of the line. */
function negatedBefore(line: string, at: number): boolean {
  const tail = line.slice(Math.max(0, at - NEGATION_WINDOW), at).trimEnd().replace(/[:-]$/u, '').trimEnd();
  return NEGATION_BEFORE.test(tail);
}

/** Whether the phrase, written whole on the line, is the label of the count: in the form of the list, carrying the value, and not negated where the line writes it. */
function isCountLabel(line: string, phrase: string, value: number): 'ok' | 'without-value' | 'without-label' {
  if (!plainNumbersIn(phrase).includes(String(value))) return 'without-value';
  const form = LABELLED_COUNT.exec(phrase);
  if (form === null || (form[1] === undefined && form[3] === undefined) || !plainNumbersIn(form[2] ?? '').includes(String(value))) return 'without-label';
  for (let at = line.indexOf(phrase); at !== -1; at = line.indexOf(phrase, at + 1)) {
    if (standsWholeAt(line, phrase, at) && !negatedBefore(line, at)) return 'ok';
  }
  return 'without-label';
}

class CountBindings {
  readonly inexactCounts: { phrase: string; value: string }[] = [];
  readonly unknownCountKeys = new Set<string>();
  readonly omittedRemainders = new Set<string>();

  /** `field` is the place of the phrase in the host evidence, reported as it is. */
  bind(label: CountLabel, key: string, line: string, phrase: string | undefined, field: string): void {
    if (label.quality === 'unknown' || label.quality === 'exact') {
      if (phrase !== undefined) refuse('unexpected-phrase', key, field);
      if (label.quality === 'unknown') this.unknownCountKeys.add(key);
      return;
    }
    if (phrase === undefined || phrase.trim() === '') refuse('missing-phrase', key, field);
    const written = (phrase ?? '').replace(/\p{Zs}/gu, ' ');
    if (!standsWhole(line.replace(/\p{Zs}/gu, ' '), written)) refuse('phrase-not-on-line', key, field);
    const normalLine = line.replace(/\p{Zs}/gu, ' ');
    const judged = isCountLabel(normalLine, written, label.value);
    if (judged === 'without-value') refuse('phrase-without-value', key, field);
    if (judged === 'without-label') refuse('phrase-without-label', key, field);
    this.inexactCounts.push({ phrase: written, value: String(label.value) });
  }
}

function countsOf(evidence: HostEvidence, index: LineIndex): CountBindings {
  const bindings = new CountBindings();
  (evidence.reads ?? []).forEach((read, position) => {
    const path = `reads.${position}`;
    const coverage = read.record.coverage;
    const omitted = read.phrases?.notRetrievedOmitted;
    if (omitted !== undefined) {
      const remainder = coverage.notRetrieved;
      const fits = omitted === true && read.record.kind === 'read' && read.phrases?.notRetrieved === undefined && (remainder.quality === 'lowerBound' || remainder.quality === 'estimated') && remainder.value === 0;
      if (!fits) refuse('unexpected-omission', read.record.key, `${path}.phrases.notRetrievedOmitted`);
    }
    bindings.bind(coverage.retrieved, read.record.key, read.line, read.phrases?.retrieved, `${path}.phrases.retrieved`);
    if (omitted === undefined) bindings.bind(coverage.notRetrieved, read.record.key, read.line, read.phrases?.notRetrieved, `${path}.phrases.notRetrieved`);
    else bindings.omittedRemainders.add(read.record.key);
  });
  (evidence.counts ?? []).forEach((count, position) => {
    const path = `counts.${position}`;
    const parsed = parseCountLabel(count.label);
    if (!parsed.ok) forward(parsed.issues, `${path}.label`);
    const line = index.lines.get(count.key);
    if (line === undefined) refuse('unresolved-line', count.key, `${path}.key`);
    bindings.bind(count.label, count.key, line ?? '', count.phrase, `${path}.phrase`);
  });
  return bindings;
}

const EXAMINED: ReadonlySet<string> = new Set(['full', 'partial', 'none']);

/** The parts each line gave, by its key; a part with an empty name, a name given twice on one line or an unknown extent is refused. */
function readPartsOf(evidence: HostEvidence): Map<string, readonly ReadPart[]> {
  const out = new Map<string, readonly ReadPart[]>();
  const take = (key: string, parts: readonly ReadPart[] | undefined, path: string): void => {
    if (parts === undefined) return;
    if (!Array.isArray(parts)) return refuse('invalid-part', key, `${path}.parts`);
    if (parts.length === 0) return;
    const seen = new Set<string>();
    const kept = parts.map((part: unknown, position): ReadPart => {
      if (typeof part !== 'object' || part === null) return refuse('invalid-part', key, `${path}.parts.${position}`);
      const { name: raw, examined } = part as { readonly name?: unknown; readonly examined?: unknown };
      const name = typeof raw === 'string' ? raw.normalize('NFC').trim() : '';
      if (name === '' || seen.has(name.toLowerCase()) || typeof examined !== 'string' || !EXAMINED.has(examined)) return refuse('invalid-part', key, `${path}.parts.${position}`);
      seen.add(name.toLowerCase());
      return { name, examined: examined as ReadPart['examined'] };
    });
    out.set(key, kept);
  };
  (evidence.reads ?? []).forEach((read, position) => take(read.record.key, read.parts, `reads.${position}`));
  (evidence.applicationReads ?? []).forEach((read, position) => take(read.key, read.parts, `applicationReads.${position}`));
  return out;
}

/** The labelled counts of each line: the two counts of a read's or a coverage line's coverage, and each count the host gave for a line. */
function lineCountsOf(evidence: HostEvidence): Map<string, readonly LineCount[]> {
  const out = new Map<string, LineCount[]>();
  const add = (key: string, label: CountLabel): void => {
    const count: LineCount = { quality: label.quality, ...(label.quality === 'unknown' ? {} : { value: label.value }), scope: label.scope };
    out.set(key, [...(out.get(key) ?? []), count]);
  };
  for (const { record } of evidence.reads ?? []) {
    add(record.key, record.coverage.retrieved);
    add(record.key, record.coverage.notRetrieved);
  }
  for (const count of evidence.counts ?? []) add(count.key, count.label);
  return out;
}

/** The keys of the elements each read listed; a listed reference that matches no element line is refused. */
function readElementsOf(evidence: HostEvidence, index: LineIndex): Map<string, readonly string[]> {
  const readElements = new Map<string, readonly string[]>();
  (evidence.reads ?? []).forEach((read, position) => {
    if (read.record.kind !== 'read') return;
    const keys = read.record.listed.map((ref, listedAt) => index.elementByRef.get(refText(ref)) ?? refuse('unresolved-reference', read.record.key, `reads.${position}.record.listed.${listedAt}`));
    readElements.set(read.record.key, [...new Set(keys)]);
  });
  (evidence.applicationReads ?? []).forEach((read, position) => {
    const keys = read.listed.map((ref, listedAt) => index.elementByRef.get(refText(ref)) ?? refuse('unresolved-reference', read.key, `applicationReads.${position}.listed.${listedAt}`));
    readElements.set(read.key, [...new Set(keys)]);
  });
  return readElements;
}

/** The rules a host opts in to; each is off when left out, and the checks then judge as before. */
export interface CheckedTextOptions {
  /** The words that place a figure: with them, a figure of a count whose scope is not the source's total is kept only when the sentence states its scope, and never beside a word of the whole source. `DEFAULT_SCOPE_WORDS` is a list to start from. */
  readonly scopeWords?: ScopeWords;
  /** Hold every comparison of two values of the cited elements to the values sent and their order. */
  readonly comparisons?: boolean;
}

/** The words of scope as given, each phrase text with a word in it; anything else is refused. */
function checkedScopeWords(words: unknown): ScopeWords {
  if (typeof words !== 'object' || words === null || Array.isArray(words)) return refuse('invalid-scope-words', 'scopeWords', 'options.scopeWords');
  const given = words as { readonly sourceWide?: unknown; readonly byScope?: unknown };
  const phrases = (list: unknown, path: string): readonly string[] => {
    if (!Array.isArray(list)) return refuse('invalid-scope-words', 'scopeWords', path);
    return list.map((phrase: unknown, position) => (typeof phrase === 'string' && /[\p{L}\p{N}]/u.test(phrase) ? phrase : refuse('invalid-scope-words', 'scopeWords', `${path}.${position}`)));
  };
  const byScope = typeof given.byScope === 'object' && given.byScope !== null && !Array.isArray(given.byScope) ? given.byScope : refuse('invalid-scope-words', 'scopeWords', 'options.scopeWords.byScope');
  return { sourceWide: phrases(given.sourceWide, 'options.scopeWords.sourceWide'), byScope: Object.fromEntries(Object.entries(byScope).map(([scope, list]) => [scope, phrases(list, `options.scopeWords.byScope.${scope}`)])) };
}

function buildCheckedText(evidence: HostEvidence, options: CheckedTextOptions): CheckedText {
  const index = indexLines(evidence);
  const readElements = readElementsOf(evidence, index);
  const propertyKeys = new Map<string, readonly string[]>();
  const rankedValues = new Map<string, readonly RankedProperty[]>();
  const elementValues = new Map<string, readonly { readonly key: string; readonly text: string; readonly masked: boolean }[]>();
  const elementEnds = new Map<string, readonly EntityEnd[]>();
  evidence.elements.forEach((element, position) => {
    const values = element.values ?? [];
    const title = element.title === undefined ? [] : [{ key: TITLE_VALUE_KEY, text: element.title, masked: false }];
    propertyKeys.set(element.key, [...new Set(values.map((value) => value.key))]);
    elementValues.set(element.key, [...title, ...values.map((value) => ({ key: value.key, text: value.text, masked: value.masked }))]);
    rankedValues.set(element.key, rankedPropertiesOf(element, `elements.${position}`));
    const own: EntityEnd[] = 'form' in element.ref ? [] : [[element.ref.entityType, element.ref.stableId]];
    elementEnds.set(element.key, (element.ends ?? own).map(([type, id]): EntityEnd => [type, id]));
  });
  const counts = countsOf(evidence, index);
  const readParts = readPartsOf(evidence);
  const remainders = new Map<string, Remainder>(
    (evidence.reads ?? []).map(({ record }) => {
      const label = record.coverage.notRetrieved;
      const omitted = counts.omittedRemainders.has(record.key);
      return [record.key, { quality: label.quality, ...(label.quality === 'unknown' ? {} : { value: label.value }), scope: label.scope, ...(omitted ? { omitted: true as const } : {}) }] as const;
    }),
  );
  const ranks = evidence.elements.some((element) => element.ranked !== undefined || element.properties !== undefined);
  return {
    text: evidence.text,
    keys: new Map([...index.lines.keys()].map((key) => [key, true] as const)),
    lines: new Map(index.lines),
    inexactCounts: counts.inexactCounts,
    unknownCountKeys: counts.unknownCountKeys,
    readKeys: new Set([...index.readKeys, ...index.coverageKeys, ...index.typologyKeys]),
    descriptionKeys: new Set(index.descriptionByKey.keys()),
    elementTypes: new Map(evidence.elements.map((element) => [element.key, `${'form' in element.ref ? 'relationship' : 'entity'} ${element.type}`] as const)),
    ...(evidence.knownWords === undefined ? {} : { knownWords: [...evidence.knownWords] }),
    elementNames: new Map(evidence.elements.map((element) => [element.key, [...new Set(element.names)]] as const)),
    propertyKeys,
    readElements,
    elementEnds,
    ...(ranks ? { rankedValues } : {}),
    remainders,
    ...(counts.omittedRemainders.size > 0 ? { omittedRemainders: counts.omittedRemainders } : {}),
    elementValues,
    ...(readParts.size > 0 ? { readParts } : {}),
    ...(options.scopeWords === undefined ? {} : { lineCounts: lineCountsOf(evidence), scopeWords: checkedScopeWords(options.scopeWords) }),
    ...(options.comparisons === true ? { comparisons: true } : {}),
  };
}

function attempt<T>(run: () => T): { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CheckedTextFailure } {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, failure: error.failure };
    throw error;
  }
}

/**
 * The engine's input from typed host evidence and the contracts' records. It holds data only (a structured clone keeps it), keeps the text sent apart
 * from the exact keys and the sent values, and returns a failure instead of a `CheckedText` when the evidence fails the contracts or the joins.
 * It validates the read and coverage records, the ranked values and the count labels, and applies no sentence-citation rule: on this direct path the host keeps its own `cites`.
 * `rankedValues` is built only when some element gave ranked values or properties, as an input that omitted the map means. The options turn on the rules of scope and of comparison, which are off without them.
 */
export function checkedTextOf(evidence: HostEvidence, options: CheckedTextOptions = {}): CheckedTextResult {
  return attempt(() => buildCheckedText(evidence, options));
}

/**
 * A sentence from its structured citations. `parseSentenceCitations` is applied once, to the citations and to the host evidence's own records (the one
 * authoritative set; the `reads` the caller sends are checked for shape only), so a read citation names only elements the host's record listed.
 * What the contracts refuse is refused with their code and the path inside this sentence, for example `unlisted-element` for a sentence that cites a read and an
 * element that read did not list, which the direct path keeps. Each citation then gets the key of its own line; a reference or description that resolves to no line is an adapter failure.
 */
export function sentenceOf(text: string, citations: SentenceCitations, evidence: HostEvidence): SentenceResult {
  return attempt(() => {
    const shape = parseWith(sentenceCitationsSchema, citations);
    if (!shape.ok) return forward(shape.issues, '');
    const index = indexLines(evidence);
    const parsed = parseSentenceCitations({ citations: shape.value.citations, reads: (evidence.reads ?? []).map((read) => read.record) });
    if (!parsed.ok) return forward(parsed.issues, '');
    const cites = parsed.value.citations.map((citation, position): string => {
      const path = `citations.${position}`;
      if (citation.kind === 'read' || citation.kind === 'coverage') return citation.key;
      if (citation.kind === 'description') return index.descriptionById.get(citation.id) ?? refuse('unresolved-description', citation.id, `${path}.id`);
      return index.elementByRef.get(refText(citation.ref)) ?? refuse('unresolved-reference', refText(citation.ref), `${path}.ref`);
    });
    return { text, cites: [...new Set(cites)] };
  });
}
