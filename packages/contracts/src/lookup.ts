import { z } from 'zod';
import { LABEL_PATTERN } from './analysis.ts';
import { jsonObjectSchema } from './json.ts';
import { parseWith, type ParseResult } from './parse.ts';
import { elementRefSchema } from './references.ts';
import type { SemanticIssue } from './shapes.ts';
import { stableCodeSchema } from './tool.ts';
import { checkInstant, instantSchema } from './values.ts';

const label = z.string().regex(new RegExp(LABEL_PATTERN));

/** What an external lookup is asked: bound to the host's record of the payload the investigator approved. */
export const lookupRequestSchema = z.strictObject({ approvalId: label, kind: label, subject: elementRefSchema, parameters: jsonObjectSchema });
export type LookupRequest = z.infer<typeof lookupRequestSchema>;

/** One item an external provider returned. `origin` is always `external`: an item holds no evidence reference, so it is never graph evidence. */
export const lookupItemSchema = z.strictObject({
  origin: z.literal('external'),
  provenance: z.strictObject({ provider: label, retrievedAt: instantSchema, version: label.optional() }),
  data: jsonObjectSchema,
});
export type LookupItem = z.infer<typeof lookupItemSchema>;

export const lookupResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('found'), items: z.array(lookupItemSchema).min(1) }),
  z.strictObject({ status: z.literal('not-found') }),
  z.strictObject({ status: z.literal('unavailable'), code: stableCodeSchema }),
]);
export type LookupResult = z.infer<typeof lookupResultSchema>;

export function checkLookupResult(result: LookupResult): SemanticIssue[] {
  if (result.status !== 'found') return [];
  return result.items.flatMap((item, index) => checkInstant(item.provenance.retrievedAt).map((issue) => ({ code: issue.code, path: `items.${index}.provenance.retrievedAt` })));
}

export const parseLookupRequest = (input: unknown): ParseResult<LookupRequest> => parseWith(lookupRequestSchema, input);

export function parseLookupResult(input: unknown): ParseResult<LookupResult> {
  const parsed = parseWith(lookupResultSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkLookupResult(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}

/**
 * The port an external lookup is asked through. It only receives a request the host already approved; confirmation, transport and disclosure are the host's.
 * Cancellation rejects the promise: it is never reported as `not-found` or `unavailable`. No implementation ships in this package.
 */
export interface LookupProvider {
  lookup(request: LookupRequest, signal: AbortSignal): Promise<LookupResult>;
}
