import { z } from 'zod';
import { LABEL_PATTERN } from './analysis.ts';
import { checkCountInstants, countLabelSchema } from './count.ts';
import { parseWith, type ParseResult } from './parse.ts';
import { elementRefSchema } from './references.ts';
import type { SemanticIssue } from './shapes.ts';
import { nameSchema, semverSchema, stableCodeSchema } from './tool.ts';
import { checkInstant, instantSchema } from './values.ts';

export const EVENT_ID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
export const SHA256_PATTERN = '^[0-9a-f]{64}$';
export const MODEL_FAILURES = ['timeout', 'unreachable', 'rejected', 'rate-limited', 'provider-error', 'bad-reply', 'truncated', 'prompt-mismatch'] as const;
export const AUDIT_RESULTS = ['success', 'denied', 'partial', 'refused', 'failed'] as const;
export const MAX_AUDIT_SUBJECTS = 20;

export type ModelFailure = (typeof MODEL_FAILURES)[number];
export type AuditResult = (typeof AUDIT_RESULTS)[number];

const label = z.string().regex(new RegExp(LABEL_PATTERN));
const tokens = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** What a model call used. An absent cache count means the provider did not report it, which is not the same as zero. */
export const usageSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('known'), inputTokens: tokens, outputTokens: tokens, cacheReadTokens: tokens.optional(), cacheWriteTokens: tokens.optional() }),
  z.strictObject({ state: z.literal('unknown') }),
]);

const callFields = {
  model: label,
  prompt: z.strictObject({ id: label, version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), sha256: z.string().regex(new RegExp(SHA256_PATTERN)) }),
  usage: usageSchema,
};

/** One model call: which model and prompt version, what it used and how it ended. It has no property that can hold a prompt, a question or a reply. */
export const modelCallRecordSchema = z.discriminatedUnion('outcome', [
  z.strictObject({ ...callFields, outcome: z.literal('ok') }),
  z.strictObject({ ...callFields, outcome: z.literal('refused') }),
  z.strictObject({ ...callFields, outcome: z.literal('cancelled') }),
  z.strictObject({ ...callFields, outcome: z.literal('failed'), failure: z.enum(MODEL_FAILURES) }),
]);
export type ModelCallRecord = z.infer<typeof modelCallRecordSchema>;

const CALL_OUTCOMES = ['ok', 'partial', 'refused', 'failed', 'denied'] as const;
const callDetail = <K extends 'tool-call' | 'operation-call'>(kind: K) =>
  z.strictObject({ kind: z.literal(kind), name: nameSchema, version: semverSchema, outcome: z.enum(CALL_OUTCOMES), elementsRead: countLabelSchema.optional(), code: stableCodeSchema.optional() });

export const auditDetailSchema = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('model-call'), record: modelCallRecordSchema }), callDetail('tool-call'), callDetail('operation-call')]);
export type AuditDetail = z.infer<typeof auditDetailSchema>;

/** One neutral event for a model call, tool call or operation call. It has no field for a prompt, a reply, a parameter or a property value. */
export const auditEventSchema = z.strictObject({
  eventId: z.string().regex(new RegExp(EVENT_ID_PATTERN)),
  at: instantSchema,
  action: label,
  actorId: label,
  traceId: label,
  result: z.enum(AUDIT_RESULTS),
  subjects: z.array(elementRefSchema).max(MAX_AUDIT_SUBJECTS).optional(),
  detail: auditDetailSchema,
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

const EXPECTED: Readonly<Record<string, AuditResult>> = {
  ok: 'success',
  partial: 'partial',
  refused: 'refused',
  failed: 'failed',
  cancelled: 'failed',
  denied: 'denied',
};

export function checkAuditEvent(event: AuditEvent): SemanticIssue[] {
  const issues = checkInstant(event.at).map((issue) => ({ code: issue.code, path: 'at' }));
  issues.push(...checkCountInstants(event.detail, 'detail'));
  const outcome = event.detail.kind === 'model-call' ? event.detail.record.outcome : event.detail.outcome;
  if (EXPECTED[outcome] !== event.result) issues.push({ code: 'result-outcome-mismatch', path: 'result' });
  return issues;
}

export function parseAuditEvent(input: unknown): ParseResult<AuditEvent> {
  const parsed = parseWith(auditEventSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkAuditEvent(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}

export const parseModelCallRecord = (input: unknown): ParseResult<ModelCallRecord> => parseWith(modelCallRecordSchema, input);

/**
 * Where a host sends audit events. `record` resolves once the host has accepted the event under its own durability rules and rejects when it cannot.
 * The library promises no durable write. A caller records a failed or cancelled call before it rethrows, and a sink must not drop an event because
 * the call's own signal was aborted.
 */
export interface AuditSink {
  record(event: AuditEvent, signal: AbortSignal): Promise<void>;
}
