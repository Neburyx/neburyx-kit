import { checkReadRecord, parseCountLabel, parseRankedValues, parseSentenceCitations, parseWith, readRecordSchema } from '@neburyx-kit/contracts';
import type { ContractIssue, CountLabel, ElementRef, EvidenceRef, RankedValues, ReadRecord, SentenceCitations } from '@neburyx-kit/contracts';
import { decimalKey, ORDERED_CLASSES, temporalKey, TIME_CLASSES } from './ordered.ts';
import type { CheckedText, EntityEnd, RankedProperty, Sentence } from './types.ts';

/** One value as the line sent it: the text as written (a masked value is its mask), whether it was masked, and its key and data class. */
export interface HostSentValue {
  readonly key: string;
  readonly text: string;
  readonly masked: boolean;
  readonly dataClass: string;
}

/**
 * A property a ranking may name, already redacted by the host. A present value carries its data class and canonical text; a masked or unavailable
 * one carries no text, and may carry the class the host chose to show for it. The contracts' ranked values fit this shape.
 */
export type HostRankedProperty =
  | { readonly key: string; readonly state: 'present'; readonly dataClass: string; readonly text: string }
  | { readonly key: string; readonly state: 'masked' | 'unavailable'; readonly dataClass?: string };

/** One element line of the text sent: an entity (its reference has no `form`) or a relationship (its reference has a `form`). */
export interface HostElement {
  /** The exact key of the line (`n1`, `e2`, ...). */
  readonly key: string;
  /** The line as it was sent. */
  readonly line: string;
  readonly ref: ElementRef | EvidenceRef;
  /** The entity type or the relationship type, as the engine names it. */
  readonly type: string;
  /** The titles and ids the line sent for this element. */
  readonly names: readonly string[];
  /** The entities a relationship joins. An entity is its own end when none are given. */
  readonly ends?: readonly EntityEnd[];
  /** The values the line sent. */
  readonly values?: readonly HostSentValue[];
  /** The contracts' ranked values of an entity: its reference must be this element's. */
  readonly ranked?: RankedValues;
  /** Host-supplied ranked properties (the only source for a relationship), and the class of a masked property or a Boolean comparison property. */
  readonly properties?: readonly HostRankedProperty[];
}

/** A read line or a coverage line, joined to its record by the record's own key. */
export interface HostRead {
  readonly record: ReadRecord;
  readonly line: string;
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

/** The count label of one line, and the phrase the text wrote for it (required for an `estimated` or `lowerBound` label). */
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
  | 'read-lists-no-element'
  | 'missing-phrase'
  | 'ranked-ref-mismatch'
  | 'duplicate-property'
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

const ELEMENT_KEY = /^[nera]\d+$/u;
const READ_KEY = /^[sc]\d+$/u;
const TYPOLOGY_KEY = /^t\d+$/u;
const DESCRIPTION_KEY = /^m\d+$/u;

/** Every line of the text, by the kind of line it is, with the joins the adapter needs. */
interface Held {
  readonly lines: Map<string, string>;
  readonly elementByRef: Map<string, string>;
  readonly elementKeys: Set<string>;
  readonly readKeys: Set<string>;
  readonly coverageKeys: Set<string>;
  readonly typologyKeys: Set<string>;
  readonly descriptionByKey: Map<string, string>;
  readonly descriptionById: Map<string, string>;
}

function hold(evidence: HostEvidence): Held {
  const held: Held = { lines: new Map(), elementByRef: new Map(), elementKeys: new Set(), readKeys: new Set(), coverageKeys: new Set(), typologyKeys: new Set(), descriptionByKey: new Map(), descriptionById: new Map() };
  const add = (key: string, line: string, pattern: RegExp, path: string): void => {
    if (!pattern.test(key)) refuse('wrong-key-kind', key, path);
    if (held.lines.has(key)) refuse('duplicate-key', key, path);
    held.lines.set(key, line);
  };
  evidence.elements.forEach((element, index) => {
    const path = `elements.${index}`;
    add(element.key, element.line, ELEMENT_KEY, `${path}.key`);
    held.elementKeys.add(element.key);
    const at = refText(element.ref);
    if (held.elementByRef.has(at)) refuse('ambiguous-reference', element.key, `${path}.ref`);
    held.elementByRef.set(at, element.key);
  });
  (evidence.reads ?? []).forEach((read, index) => {
    const path = `reads.${index}`;
    add(read.record.key, read.line, READ_KEY, `${path}.record.key`);
    (read.record.kind === 'read' ? held.readKeys : held.coverageKeys).add(read.record.key);
  });
  (evidence.typology ?? []).forEach((line, index) => {
    add(line.key, line.line, TYPOLOGY_KEY, `typology.${index}.key`);
    held.typologyKeys.add(line.key);
  });
  (evidence.descriptions ?? []).forEach((description, index) => {
    const path = `descriptions.${index}`;
    add(description.key, description.line, DESCRIPTION_KEY, `${path}.key`);
    if (held.descriptionById.has(description.id)) refuse('ambiguous-description', description.id, `${path}.id`);
    held.descriptionById.set(description.id, description.key);
    held.descriptionByKey.set(description.key, description.id);
  });
  return held;
}

/** A read record as the contracts see it: the schema, then the rules a schema cannot state. */
function checkRecord(record: ReadRecord, path: string): void {
  const parsed = parseWith(readRecordSchema, record);
  if (!parsed.ok) return forward(parsed.issues, path);
  const issues = checkReadRecord(parsed.value);
  if (issues.length > 0) forward(issues, path);
}

const orderedKeyOf = (dataClass: string, text: string): string | undefined => (dataClass === 'number' ? decimalKey(text) : temporalKey(dataClass, text));

/** The ranked properties of one element: only a present, ordered value that reads is converted to the engine's comparison key; the key and class of every other property are kept. */
function rankedOf(element: HostElement, path: string): RankedProperty[] {
  const properties: RankedProperty[] = [];
  const convert = (value: HostRankedProperty, at: string): RankedProperty => {
    if (value.state !== 'present') return { key: value.key, dataClass: value.dataClass ?? value.state };
    if (!ORDERED_CLASSES.has(value.dataClass) && !TIME_CLASSES.has(value.dataClass)) return { key: value.key, dataClass: value.dataClass };
    const key = orderedKeyOf(value.dataClass, value.text);
    if (key === undefined) return refuse('unreadable-ordered-value', element.key, at);
    return { key: value.key, dataClass: value.dataClass, value: key };
  };
  if (element.ranked !== undefined) {
    const parsed = parseRankedValues(element.ranked);
    if (!parsed.ok) forward(parsed.issues, `${path}.ranked`);
    if (refText(element.ranked.ref) !== refText(element.ref)) refuse('ranked-ref-mismatch', element.key, `${path}.ranked.ref`);
    element.ranked.values.forEach((value, index) => properties.push(convert(value, `${path}.ranked.values.${index}`)));
  }
  (element.properties ?? []).forEach((value, index) => {
    const at = `${path}.properties.${index}`;
    const existing = properties.findIndex((property) => property.key === value.key);
    if (existing < 0) return void properties.push(convert(value, at));
    const held = element.ranked?.values.find((ranked) => ranked.key === value.key);
    if (held === undefined || held.state === 'present' || value.state === 'present') return refuse('duplicate-property', element.key, at);
    if (value.dataClass !== undefined) properties[existing] = { key: value.key, dataClass: value.dataClass };
  });
  return properties;
}

function countsOf(evidence: HostEvidence, held: Held): Pick<CheckedText, 'inexactCounts' | 'unknownCountKeys'> {
  const inexactCounts: { phrase: string; value: string }[] = [];
  const unknownCountKeys = new Set<string>();
  (evidence.counts ?? []).forEach((count, index) => {
    const path = `counts.${index}`;
    const parsed = parseCountLabel(count.label);
    if (!parsed.ok) forward(parsed.issues, `${path}.label`);
    if (!held.lines.has(count.key)) refuse('unresolved-line', count.key, `${path}.key`);
    const label = count.label;
    if (label.quality === 'unknown') unknownCountKeys.add(count.key);
    else if (label.quality !== 'exact') {
      if (count.phrase === undefined || count.phrase.trim() === '') refuse('missing-phrase', count.key, `${path}.phrase`);
      inexactCounts.push({ phrase: count.phrase ?? '', value: String(label.value) });
    }
  });
  return { inexactCounts, unknownCountKeys };
}

function build(evidence: HostEvidence): CheckedText {
  const held = hold(evidence);
  const readElements = new Map<string, readonly string[]>();
  (evidence.reads ?? []).forEach((read, index) => {
    const path = `reads.${index}`;
    checkRecord(read.record, `${path}.record`);
    if (read.record.kind !== 'read') return;
    const resolved = [...new Set(read.record.listed.flatMap((ref) => held.elementByRef.get(refText(ref)) ?? []))];
    if (read.record.listed.length > 0 && resolved.length === 0) refuse('read-lists-no-element', read.record.key, `${path}.record.listed`);
    readElements.set(read.record.key, resolved);
  });
  const propertyKeys = new Map<string, readonly string[]>();
  const rankedValues = new Map<string, readonly RankedProperty[]>();
  const elementValues = new Map<string, readonly { readonly key: string; readonly text: string; readonly masked: boolean }[]>();
  const elementEnds = new Map<string, readonly EntityEnd[]>();
  evidence.elements.forEach((element, index) => {
    const path = `elements.${index}`;
    const values = element.values ?? [];
    propertyKeys.set(element.key, [...new Set(values.map((value) => value.key))]);
    elementValues.set(element.key, values.map((value) => ({ key: value.key, text: value.text, masked: value.masked })));
    rankedValues.set(element.key, rankedOf(element, path));
    const own: EntityEnd[] = 'form' in element.ref ? [] : [[element.ref.entityType, element.ref.stableId]];
    elementEnds.set(element.key, (element.ends ?? own).map(([type, id]): EntityEnd => [type, id]));
  });
  const counts = countsOf(evidence, held);
  return {
    text: evidence.text,
    keys: new Map([...held.lines.keys()].map((key) => [key, true] as const)),
    lines: new Map(held.lines),
    ...counts,
    readKeys: new Set([...held.readKeys, ...held.coverageKeys, ...held.typologyKeys]),
    descriptionKeys: new Set(held.descriptionByKey.keys()),
    elementTypes: new Map(evidence.elements.map((element) => [element.key, `${'form' in element.ref ? 'relationship' : 'entity'} ${element.type}`] as const)),
    ...(evidence.knownWords === undefined ? {} : { knownWords: [...evidence.knownWords] }),
    elementNames: new Map(evidence.elements.map((element) => [element.key, [...new Set(element.names)]] as const)),
    propertyKeys,
    readElements,
    elementEnds,
    rankedValues,
    elementValues,
  };
}

function guarded<T>(run: () => T): { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CheckedTextFailure } {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, failure: error.failure };
    throw error;
  }
}

/**
 * The engine's input from typed host evidence and the contracts' records. It holds data only (a structured clone keeps it), keeps the text sent apart
 * from the exact keys and the sent values, and returns a failure instead of a `CheckedText` when the evidence fails the contracts or the join.
 * It validates the evidence records, ranked values and count labels, and applies no sentence-citation rule: the direct path keeps the host's own `cites`.
 */
export function checkedTextOf(evidence: HostEvidence): CheckedTextResult {
  return guarded(() => build(evidence));
}

/**
 * A sentence from its structured citations: `parseSentenceCitations` is applied once, so what the contracts refuse is refused here with their code and the
 * path of this sentence, among it a sentence that cites a read and an element that read did not list (`unlisted-element`), which the direct path keeps.
 * Each citation gets the key of its own line; one that resolves to no line, or to two, is refused with an adapter failure.
 */
export function sentenceOf(text: string, citations: SentenceCitations, evidence: HostEvidence): SentenceResult {
  return guarded(() => {
    const parsed = parseSentenceCitations(citations);
    if (!parsed.ok) return forward(parsed.issues, '');
    const held = hold(evidence);
    const cites: string[] = [];
    parsed.value.citations.forEach((citation, index) => {
      const path = `citations.${index}`;
      if (citation.kind === 'read') {
        if (!held.readKeys.has(citation.key)) refuse('unresolved-line', citation.key, `${path}.key`);
        cites.push(citation.key);
      } else if (citation.kind === 'coverage') {
        if (!held.coverageKeys.has(citation.key)) refuse('unresolved-line', citation.key, `${path}.key`);
        cites.push(citation.key);
      } else if (citation.kind === 'description') {
        const key = held.descriptionById.get(citation.id);
        if (key === undefined) refuse('unresolved-description', citation.id, `${path}.id`);
        cites.push(key ?? '');
      } else {
        const key = held.elementByRef.get(refText(citation.ref));
        if (key === undefined) refuse('unresolved-reference', refText(citation.ref), `${path}.ref`);
        cites.push(key ?? '');
      }
    });
    return { text, cites: [...new Set(cites)] };
  });
}
