import { z } from 'zod';
import { parseWith, type ParseResult } from './parse.ts';
import type { SemanticIssue } from './shapes.ts';
import { isValidDate } from './temporal.ts';
import { instantSchema } from './values.ts';

export const COUNT_QUALITIES = ['exact', 'estimated', 'lowerBound', 'unknown'] as const;
export const MAX_COUNT_VALUE = Number.MAX_SAFE_INTEGER;
export const MAX_SCOPE_LENGTH = 64;
export const SCOPE_PATTERN = '^[a-z][a-z0-9-]*(:[A-Za-z0-9._-]+)?$';

/** The scopes the libraries use. A rule that names a scope matches it exactly, never by prefix. */
export const COUNT_SCOPES = {
  input: 'input',
  page: 'page',
  notRetrieved: 'not-retrieved',
  members: 'members',
  sourceTotal: 'source-total',
} as const;

export const countScopeSchema = z.string().max(MAX_SCOPE_LENGTH).regex(new RegExp(SCOPE_PATTERN));
export type CountScope = z.infer<typeof countScopeSchema>;

const wholeCount = z.number().int().min(0).max(MAX_COUNT_VALUE);

const unknownCount = z.strictObject({ quality: z.literal('unknown'), scope: countScopeSchema });
const estimatedCount = z.strictObject({ quality: z.literal('estimated'), value: wholeCount, scope: countScopeSchema, observedAt: instantSchema.optional() });
const knownCount = z.strictObject({ quality: z.enum(['exact', 'lowerBound']), value: wholeCount, scope: countScopeSchema });

/**
 * A count with its quality and scope. `unknown` has no value; only `estimated` may carry the time its source computed it.
 * A count over the input is exact within the input, so its scope says so.
 */
export const countLabelSchema = z.union([unknownCount, estimatedCount, knownCount]);
export type CountLabel = z.infer<typeof countLabelSchema>;

const join = (prefix: string, part: string): string => (prefix === '' ? part : `${prefix}.${part}`);

/**
 * Finds every estimated count inside a value whose `observedAt` is not a day that exists (`invalid-instant`). The walk reads the value only to find
 * count labels; a path names places, never text.
 */
export function checkCountInstants(value: unknown, prefix = ''): SemanticIssue[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => checkCountInstants(item, join(prefix, String(index))));
  if (typeof value !== 'object' || value === null) return [];
  const record = Object.fromEntries(Object.entries(value));
  const own = record.quality === 'estimated' && typeof record.observedAt === 'string' && !isValidDate(record.observedAt) ? [{ code: 'invalid-instant', path: join(prefix, 'observedAt') }] : [];
  return [...own, ...Object.entries(record).flatMap(([key, item]) => checkCountInstants(item, join(prefix, key)))];
}

export const checkCountLabel = (count: CountLabel): SemanticIssue[] => checkCountInstants(count);

export function parseCountLabel(input: unknown): ParseResult<CountLabel> {
  const parsed = parseWith(countLabelSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkCountLabel(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
export const parseCountScope = (input: unknown): ParseResult<CountScope> => parseWith(countScopeSchema, input);
