import { z } from 'zod';
import { normalizeIdentifier, normalizeName } from './normalize.ts';

export const MAX_ENTRIES = 100000;
export const MAX_VALUE_LENGTH = 256;
export const MAX_LABEL_LENGTH = 128;
export const MAX_VALUES_PER_ENTRY = 20;

export interface ListIssue {
  readonly code: string;
  /** Names a place in the list, never a value. */
  readonly path: string;
}

const label = z.string().min(1).max(MAX_LABEL_LENGTH);
const value = z.string().min(1).max(MAX_VALUE_LENGTH);

const identifierSchema = z.strictObject({ kind: label, value });
const entrySchema = z.strictObject({
  entryId: label,
  names: z.array(value).min(1).max(MAX_VALUES_PER_ENTRY),
  identifiers: z.array(identifierSchema).max(MAX_VALUES_PER_ENTRY),
  category: label.optional(),
});
export const screeningListSchema = z.strictObject({
  listId: label,
  version: label,
  provenance: z.strictObject({ source: value, publishedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional() }),
  entries: z.array(entrySchema).max(MAX_ENTRIES),
});

export type ListIdentifier = z.infer<typeof identifierSchema>;
export type ListEntry = z.infer<typeof entrySchema>;
export type ScreeningList = z.infer<typeof screeningListSchema>;

const NAMES_OR_IDENTIFIERS = new Set(['names', 'identifiers']);

function codeOf(issue: z.core.$ZodIssue): string {
  const last = issue.path[issue.path.length - 1];
  if (issue.code === 'too_big' && issue.path.length === 1 && last === 'entries') return 'too-many-entries';
  if (issue.code === 'too_big' && typeof last === 'string' && NAMES_OR_IDENTIFIERS.has(last)) return 'too-many-values';
  if (issue.code === 'too_small' && last === 'names') return 'too-many-values';
  if (issue.code === 'too_big' && issue.origin === 'string') return 'value-too-long';
  return 'invalid-shape';
}

export type ParsedList = { readonly ok: true; readonly value: ScreeningList } | { readonly ok: false; readonly issues: readonly ListIssue[] };

/** Reads a list the host loaded. A list over a limit is refused, never truncated; an issue names the code and the place, never the value. */
export function parseScreeningList(input: unknown): ParsedList {
  const parsed = screeningListSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, issues: parsed.error.issues.map((issue) => ({ code: codeOf(issue), path: issue.path.map(String).join('.') })) };
}

/** The rules a shape cannot state: a repeated entry ID, and a name or identifier that normalizes to nothing. */
export function checkScreeningList(list: ScreeningList): ListIssue[] {
  const issues: ListIssue[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of list.entries.entries()) {
    if (seen.has(entry.entryId)) issues.push({ code: 'duplicate-entry', path: `entries.${index}.entryId` });
    seen.add(entry.entryId);
    for (const [at, name] of entry.names.entries()) if (normalizeName(name).length === 0) issues.push({ code: 'empty-normalized-value', path: `entries.${index}.names.${at}` });
    for (const [at, identifier] of entry.identifiers.entries()) if (normalizeIdentifier(identifier.value) === '') issues.push({ code: 'empty-normalized-value', path: `entries.${index}.identifiers.${at}.value` });
  }
  return issues;
}
