import { z } from 'zod';
import { checkCoverage, coverageSchema } from './coverage.ts';
import { parseWith, type ParseResult } from './parse.ts';
import { checkCitedRef, elementRefSchema, evidenceRefSchema } from './references.ts';
import type { SemanticIssue } from './shapes.ts';
import { checkValues, rankedValueSchema } from './values.ts';

const key = z.string().min(1);
const citedRef = z.union([elementRefSchema, evidenceRefSchema]);

/** What a statement rests on: an element or an evidence reference, a read that listed elements, a coverage line, or an approved description. */
export const citationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('element'), ref: citedRef, keys: z.array(key).optional() }),
  z.strictObject({ kind: z.literal('read'), key }),
  z.strictObject({ kind: z.literal('coverage'), key }),
  z.strictObject({ kind: z.literal('description'), id: key }),
]);
export type Citation = z.infer<typeof citationSchema>;

/** A read the host ran, with what it listed, or a coverage line that lists nothing and so cannot stand for an element. */
export const readRecordSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('read'), key, listed: z.array(citedRef), coverage: coverageSchema }),
  z.strictObject({ kind: z.literal('coverage'), key, coverage: coverageSchema }),
]);
export type ReadRecord = z.infer<typeof readRecordSchema>;

/** The values of one element that a ranking may compare; `text` is the canonical text of each value's class. */
export const rankedValuesSchema = z.strictObject({ ref: elementRefSchema, values: z.array(rankedValueSchema) });
export type RankedValues = z.infer<typeof rankedValuesSchema>;

export const sentenceCitationsSchema = z.strictObject({ citations: z.array(citationSchema), reads: z.array(readRecordSchema) });
export type SentenceCitations = z.infer<typeof sentenceCitationsSchema>;

const refKey = (ref: unknown): string => JSON.stringify(ref);

/**
 * The rules on the citations of one sentence: a read or coverage citation needs its record, and a sentence that cites a read may name only
 * elements that read listed. A sentence that cites only an element, or only coverage, is not refused.
 */
export function checkSentenceCitations(input: SentenceCitations): SemanticIssue[] {
  const issues: SemanticIssue[] = [
    ...input.reads.flatMap((record, index) => checkReadRecord(record).map((issue) => ({ code: issue.code, path: `reads.${index}.${issue.path}` }))),
    ...input.citations.flatMap((citation, index) => checkCitation(citation).map((issue) => ({ code: issue.code, path: `citations.${index}.${issue.path}` }))),
  ];
  const reads = new Map(input.reads.filter((record) => record.kind === 'read').map((record) => [record.key, record]));
  const coverageKeys = new Set(input.reads.filter((record) => record.kind === 'coverage').map((record) => record.key));
  const citedReads = input.citations.flatMap((citation) => (citation.kind === 'read' ? [reads.get(citation.key)] : []));
  const listed = new Set(citedReads.flatMap((record) => (record === undefined ? [] : record.listed.map(refKey))));
  input.citations.forEach((citation, index) => {
    const at = `citations.${index}`;
    if (citation.kind === 'read' && !reads.has(citation.key)) issues.push({ code: 'unknown-read', path: `${at}.key` });
    if (citation.kind === 'coverage' && !coverageKeys.has(citation.key)) issues.push({ code: 'unknown-coverage', path: `${at}.key` });
    if (citation.kind === 'element' && citedReads.length > 0 && !listed.has(refKey(citation.ref))) issues.push({ code: 'unlisted-element', path: `${at}.ref` });
  });
  return issues;
}

/** The rules on one citation: an element citation's reference follows the rules of its form. */
export function checkCitation(citation: Citation): SemanticIssue[] {
  return citation.kind === 'element' ? checkCitedRef(citation.ref, 'ref') : [];
}

/** The rules on one read record: its coverage, and the references it listed. */
export function checkReadRecord(record: ReadRecord): SemanticIssue[] {
  const coverage = checkCoverage(record.coverage).map((issue) => ({ code: issue.code, path: `coverage.${issue.path}` }));
  const listed = record.kind === 'read' ? record.listed.flatMap((ref, index) => checkCitedRef(ref, `listed.${index}`)) : [];
  return [...coverage, ...listed];
}

export const checkRankedValues = (record: RankedValues): SemanticIssue[] => checkValues(record.values);

export function parseCitation(input: unknown): ParseResult<Citation> {
  const parsed = parseWith(citationSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkCitation(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}

export function parseSentenceCitations(input: unknown): ParseResult<SentenceCitations> {
  const parsed = parseWith(sentenceCitationsSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkSentenceCitations(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}

export function parseRankedValues(input: unknown): ParseResult<RankedValues> {
  const parsed = parseWith(rankedValuesSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkRankedValues(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
