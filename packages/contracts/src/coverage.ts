import { z } from 'zod';
import { COUNT_SCOPES, checkCountInstants, countLabelSchema, type CountLabel } from './count.ts';
import { parseWith, type ParseResult } from './parse.ts';
import type { SemanticIssue } from './shapes.ts';

export const COVERAGE_SCOPES = ['input', 'page'] as const;

/**
 * How much of the source a result saw. `retrieved` counts the physical relationships loaded (a stored edge counts 1, an aggregate its member count, an
 * intermediary link its two legs, a derived edge none) and carries the same scope as the coverage; `notRetrieved` counts what the loaded entities have
 * beyond that; `uncounted` is how many loaded entities the remainder could not be counted for. A weaker `notRetrieved` quality is shown, never an exact total.
 */
export const coverageSchema = z.strictObject({
  scope: z.enum(COVERAGE_SCOPES),
  retrieved: countLabelSchema,
  notRetrieved: countLabelSchema,
  uncounted: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export type Coverage = z.infer<typeof coverageSchema>;

const scopeOf = (count: CountLabel): string => count.scope;

export function checkCoverage(coverage: Coverage): SemanticIssue[] {
  const issues: SemanticIssue[] = checkCountInstants(coverage);
  if (scopeOf(coverage.retrieved) !== coverage.scope) issues.push({ code: 'retrieved-scope-mismatch', path: 'retrieved.scope' });
  if (scopeOf(coverage.notRetrieved) !== COUNT_SCOPES.notRetrieved) issues.push({ code: 'not-retrieved-scope-mismatch', path: 'notRetrieved.scope' });
  return issues;
}

export function parseCoverage(input: unknown): ParseResult<Coverage> {
  const parsed = parseWith(coverageSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkCoverage(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
