import { z } from 'zod';
import { parseWith, type ParseResult } from './parse.ts';
import type { SemanticIssue } from './shapes.ts';

const text = z.string().min(1);
const WHOLE_NUMBER_MAX = Number.MAX_SAFE_INTEGER;

/** One entity of one source: the source, its entity type and its stable ID. */
export const elementRefSchema = z.strictObject({ sourceId: text, entityType: text, stableId: text });
export type ElementRef = z.infer<typeof elementRefSchema>;

/** A stored relationship. It names its type and the entity types of its ends because a stable ID is unique per relationship type and mapping row, not across types. */
export const storedEvidenceRefSchema = z.strictObject({ form: z.literal('stored'), sourceId: text, type: text, from: text, to: text, stableId: text });
export type StoredEvidenceRef = z.infer<typeof storedEvidenceRefSchema>;

/** All relationships of one type between two entities, when no single one is named. */
export const aggregateEvidenceRefSchema = z.strictObject({ form: z.literal('aggregate'), sourceId: text, type: text, from: elementRefSchema, to: elementRefSchema });
export type AggregateEvidenceRef = z.infer<typeof aggregateEvidenceRefSchema>;

export const derivedEvidenceRefSchema = z.strictObject({
  form: z.literal('derived'),
  sourceId: text,
  ruleId: text,
  ruleVersion: z.number().int().min(0).max(WHOLE_NUMBER_MAX),
  from: elementRefSchema,
  to: elementRefSchema,
  supporting: z.array(z.discriminatedUnion('form', [storedEvidenceRefSchema, aggregateEvidenceRefSchema])).optional(),
});

/** A link a host builds through an intermediary: the intermediary and the two stored legs that meet at it (the first runs into it, the second out of it). */
export const viaEvidenceRefSchema = z.strictObject({ form: z.literal('via'), sourceId: text, intermediary: elementRefSchema, firstLeg: storedEvidenceRefSchema, secondLeg: storedEvidenceRefSchema });

/** The physical evidence an element or result rests on, in one of four forms. */
export const evidenceRefSchema = z.discriminatedUnion('form', [storedEvidenceRefSchema, aggregateEvidenceRefSchema, derivedEvidenceRefSchema, viaEvidenceRefSchema]);
export type EvidenceRef = z.infer<typeof evidenceRefSchema>;

/**
 * The rules on one reference that a schema cannot state. A `via` reference is a link built through an intermediary: its first leg runs into the intermediary,
 * its second runs out of it, the two legs are different relationships, and both come from the reference's own source.
 */
export function checkEvidenceRef(ref: EvidenceRef): SemanticIssue[] {
  if (ref.form !== 'via') return [];
  const issues: SemanticIssue[] = [];
  if (JSON.stringify(ref.firstLeg) === JSON.stringify(ref.secondLeg)) issues.push({ code: 'repeated-leg', path: 'secondLeg' });
  if (ref.firstLeg.to !== ref.intermediary.entityType || ref.secondLeg.from !== ref.intermediary.entityType) issues.push({ code: 'leg-mismatch', path: '' });
  if (ref.firstLeg.sourceId !== ref.sourceId) issues.push({ code: 'leg-source-mismatch', path: 'firstLeg.sourceId' });
  if (ref.secondLeg.sourceId !== ref.sourceId) issues.push({ code: 'leg-source-mismatch', path: 'secondLeg.sourceId' });
  return issues;
}

const join = (prefix: string, path: string): string => (path === '' ? prefix : `${prefix}.${path}`);

/** The same rules for a reference held under `prefix`; an element reference has none. */
export function checkCitedRef(ref: ElementRef | EvidenceRef, prefix: string): SemanticIssue[] {
  return 'form' in ref ? checkEvidenceRef(ref).map((issue) => ({ code: issue.code, path: join(prefix, issue.path) })) : [];
}

export const parseElementRef = (input: unknown): ParseResult<ElementRef> => parseWith(elementRefSchema, input);
export function parseEvidenceRef(input: unknown): ParseResult<EvidenceRef> {
  const parsed = parseWith(evidenceRefSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkEvidenceRef(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
