import { z } from 'zod';
import { COUNT_SCOPES, checkCountInstants, countLabelSchema, type CountLabel } from './count.ts';
import { checkCoverage } from './coverage.ts';
import { jsonObjectSchema } from './json.ts';
import { parseWith, type ParseResult } from './parse.ts';
import { checkCitedRef, evidenceRefSchema } from './references.ts';
import type { SemanticIssue } from './shapes.ts';
import { nameSchema, semverSchema, stableCodeSchema } from './tool.ts';

export const SKIP_CODES = ['masked-value', 'unavailable-value', 'incomplete-link', 'missing-time', 'member-data-unavailable'] as const;
export const REFUSAL_CODES = ['limit-elements', 'limit-edges', 'limit-path-length', 'limit-cycles', 'limit-steps', 'deadline', 'cancelled', 'member-data-unavailable'] as const;
export const LABEL_PATTERN = '^[A-Za-z0-9._:/-]{1,200}$';

export type SkipCode = (typeof SKIP_CODES)[number];
export type RefusalCode = (typeof REFUSAL_CODES)[number];

const MAX_COUNT = Number.MAX_SAFE_INTEGER;

/** How much of the input an analysis saw: the coverage shape with the scope fixed to `input`. */
export const inputCoverageSchema = z.strictObject({
  scope: z.literal(COUNT_SCOPES.input),
  retrieved: countLabelSchema,
  notRetrieved: countLabelSchema,
  uncounted: z.number().int().min(0).max(MAX_COUNT),
});
export type InputCoverage = z.infer<typeof inputCoverageSchema>;

/** A named count of one finding, always a count label, never a bare number. */
export const findingCountSchema = z.strictObject({ name: z.string().regex(new RegExp(LABEL_PATTERN)), count: countLabelSchema });

/** One result of an algorithm: a payload the algorithm owns, the evidence it rests on, and its counts. */
export const findingSchema = z.strictObject({ payload: jsonObjectSchema, evidence: z.array(evidenceRefSchema).min(1), counts: z.array(findingCountSchema) });
export type Finding = z.infer<typeof findingSchema>;

export const skippedSchema = z.strictObject({ code: z.enum(SKIP_CODES), count: countLabelSchema });

export const completionSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('complete') }),
  z.strictObject({ status: z.literal('partial'), notDone: z.array(z.strictObject({ code: stableCodeSchema, count: countLabelSchema.optional() })).min(1) }),
  z.strictObject({ status: z.literal('refused'), code: z.enum(REFUSAL_CODES) }),
]);
export type Completion = z.infer<typeof completionSchema>;

/** The one serializable result of every algorithm. */
export const analysisResultSchema = z.strictObject({
  algorithm: z.strictObject({ name: nameSchema, version: semverSchema }),
  settings: jsonObjectSchema,
  input: inputCoverageSchema,
  findings: z.array(findingSchema),
  skipped: z.array(skippedSchema),
  completion: completionSchema,
});
export type AnalysisResult = z.infer<typeof analysisResultSchema>;

const scopeOf = (count: CountLabel): string => count.scope;

export const checkInputCoverage = (coverage: InputCoverage): SemanticIssue[] => checkCoverage(coverage);

/** The rules on one finding: its evidence follows the rules of its form, a count name is used once and an estimate's instant exists. */
export function checkFinding(finding: Finding): SemanticIssue[] {
  const issues: SemanticIssue[] = [
    ...finding.evidence.flatMap((ref, index) => checkCitedRef(ref, `evidence.${index}`)),
    ...checkCountInstants(finding.counts, 'counts'),
  ];
  const names = new Set<string>();
  finding.counts.forEach((count, at) => {
    if (names.has(count.name)) issues.push({ code: 'duplicate-count-name', path: `counts.${at}.name` });
    names.add(count.name);
  });
  return issues;
}

export function checkAnalysisResult(result: AnalysisResult): SemanticIssue[] {
  const issues: SemanticIssue[] = checkInputCoverage(result.input).map((issue) => ({ code: issue.code, path: `input.${issue.path}` }));
  issues.push(...checkCountInstants(result.skipped, 'skipped'), ...checkCountInstants(result.completion, 'completion'));
  const seen = new Set<string>();
  result.skipped.forEach((skip, index) => {
    if (seen.has(skip.code)) issues.push({ code: 'duplicate-skip-code', path: `skipped.${index}.code` });
    seen.add(skip.code);
    if (scopeOf(skip.count) !== COUNT_SCOPES.input) issues.push({ code: 'skip-scope-mismatch', path: `skipped.${index}.count.scope` });
  });
  result.findings.forEach((finding, index) => issues.push(...checkFinding(finding).map((issue) => ({ code: issue.code, path: `findings.${index}.${issue.path}` }))));
  if (result.completion.status === 'refused' && result.findings.length > 0) issues.push({ code: 'refused-with-findings', path: 'findings' });
  return issues;
}

export const parseAnalysisResult = (input: unknown): ParseResult<AnalysisResult> => {
  const parsed = parseWith(analysisResultSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkAnalysisResult(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
};
