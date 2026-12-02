import { z } from 'zod';
import { parseWith, type ParseResult } from './parse.ts';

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
const observedAt = z.string().min(1);

const unknownCount = z.strictObject({ quality: z.literal('unknown'), scope: countScopeSchema });
const estimatedCount = z.strictObject({ quality: z.literal('estimated'), value: wholeCount, scope: countScopeSchema, observedAt: observedAt.optional() });
const knownCount = z.strictObject({ quality: z.enum(['exact', 'lowerBound']), value: wholeCount, scope: countScopeSchema });

/**
 * A count with its quality and scope. `unknown` has no value; only `estimated` may carry the time its source computed it.
 * A count over the input is exact within the input, so its scope says so.
 */
export const countLabelSchema = z.union([unknownCount, estimatedCount, knownCount]);
export type CountLabel = z.infer<typeof countLabelSchema>;

export const parseCountLabel = (input: unknown): ParseResult<CountLabel> => parseWith(countLabelSchema, input);
export const parseCountScope = (input: unknown): ParseResult<CountScope> => parseWith(countScopeSchema, input);
