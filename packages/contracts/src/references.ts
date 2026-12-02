import { z } from 'zod';
import { parseWith, type ParseResult } from './parse.ts';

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

/** A link a host builds through an intermediary: the intermediary and the two stored legs that meet at it. */
export const viaEvidenceRefSchema = z.strictObject({ form: z.literal('via'), sourceId: text, intermediary: elementRefSchema, firstLeg: storedEvidenceRefSchema, secondLeg: storedEvidenceRefSchema });

/** The physical evidence an element or result rests on, in one of four forms. */
export const evidenceRefSchema = z.discriminatedUnion('form', [storedEvidenceRefSchema, aggregateEvidenceRefSchema, derivedEvidenceRefSchema, viaEvidenceRefSchema]);
export type EvidenceRef = z.infer<typeof evidenceRefSchema>;

export const parseElementRef = (input: unknown): ParseResult<ElementRef> => parseWith(elementRefSchema, input);
export const parseEvidenceRef = (input: unknown): ParseResult<EvidenceRef> => parseWith(evidenceRefSchema, input);
