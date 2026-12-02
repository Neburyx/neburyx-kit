import { z } from 'zod';
import { checkCitation, citationSchema } from './citation.ts';
import { checkCoverage, coverageSchema } from './coverage.ts';
import { checkCountInstants, countLabelSchema } from './count.ts';
import { compileEmbeddedSchema, checkEmbeddedSchema } from './json-schema-subset.ts';
import { jsonObjectSchema } from './json.ts';
import { parseWith, type ParseResult } from './parse.ts';
import type { SemanticIssue } from './shapes.ts';

export const SEMVER_PATTERN =
  '^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(\\+([0-9a-zA-Z-]+(\\.[0-9a-zA-Z-]+)*))?$';
export const NAME_PATTERN = '^[a-z][a-z0-9_]{0,63}$';
export const STABLE_CODE_PATTERN = '^[a-z][a-z0-9-]{0,63}$';
export const TOOL_KINDS = ['read', 'analysis', 'screening'] as const;
export const COST_CLASSES = ['low', 'medium', 'high'] as const;

/** A Semantic Versioning 2.0.0 version. */
export const semverSchema = z.string().regex(new RegExp(SEMVER_PATTERN));
/** The name of a tool, operation or algorithm. */
export const nameSchema = z.string().regex(new RegExp(NAME_PATTERN));
/** A stable machine-readable code: lower case words joined by hyphens. */
export const stableCodeSchema = z.string().regex(new RegExp(STABLE_CODE_PATTERN));

export type ToolKind = (typeof TOOL_KINDS)[number];
export type CostClass = (typeof COST_CLASSES)[number];

/**
 * What a tool is: its canonical name and version, the kind it belongs to, a relative cost class a host maps to its own budgets, and the JSON Schema
 * of its input and output. A host-owned dispatch ID and any name shown to a model are separate and not part of this contract.
 */
export const toolDescriptorSchema = z.strictObject({
  name: nameSchema,
  version: semverSchema,
  kind: z.enum(TOOL_KINDS),
  costClass: z.enum(COST_CLASSES),
  inputSchema: jsonObjectSchema,
  outputSchema: jsonObjectSchema,
});
export type ToolDescriptor = z.infer<typeof toolDescriptorSchema>;

const omittedSchema = z.strictObject({ code: stableCodeSchema, count: countLabelSchema.optional() });

/** One result, with one status: `ok`, `partial` (with what was left out), `refused` or `failed` (with a code and nothing else). */
export const toolResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), output: jsonObjectSchema, citations: z.array(citationSchema), coverage: coverageSchema.optional() }),
  z.strictObject({ status: z.literal('partial'), output: jsonObjectSchema, citations: z.array(citationSchema), coverage: coverageSchema.optional(), omitted: z.array(omittedSchema).min(1) }),
  z.strictObject({ status: z.literal('refused'), code: stableCodeSchema }),
  z.strictObject({ status: z.literal('failed'), code: stableCodeSchema }),
]);
export type ToolResult = z.infer<typeof toolResultSchema>;

/** The rules on a result's own parts: its coverage, its citations and the counts of what was left out. */
export function checkToolResultParts(result: ToolResult): SemanticIssue[] {
  if (result.status === 'refused' || result.status === 'failed') return [];
  const coverage = result.coverage === undefined ? [] : checkCoverage(result.coverage).map((issue) => ({ code: issue.code, path: `coverage.${issue.path}` }));
  const citations = result.citations.flatMap((citation, index) => checkCitation(citation).map((issue) => ({ code: issue.code, path: `citations.${index}.${issue.path}` })));
  return [...coverage, ...citations, ...(result.status === 'partial' ? checkCountInstants(result.omitted, 'omitted') : [])];
}

/** The embedded schemas of a descriptor, each checked against the supported subset. The envelope is checked by its own shape. */
export function checkDescriptorSchemas(descriptor: ToolDescriptor): SemanticIssue[] {
  return [
    ...checkEmbeddedSchema(descriptor.inputSchema).map((issue) => ({ code: issue.code, path: `inputSchema.${issue.path}` })),
    ...checkEmbeddedSchema(descriptor.outputSchema).map((issue) => ({ code: issue.code, path: `outputSchema.${issue.path}` })),
  ];
}

/** Checks a result against its descriptor: the output meets the output schema, and a `read` or `analysis` result that carries output names what it rests on. */
export function checkToolResult(descriptor: ToolDescriptor, result: ToolResult): SemanticIssue[] {
  if (result.status === 'refused' || result.status === 'failed') return [];
  const issues: SemanticIssue[] = checkToolResultParts(result);
  const compiled = compileEmbeddedSchema(descriptor.outputSchema);
  if (!compiled.ok) issues.push({ code: 'output-schema-unsupported', path: 'outputSchema' });
  else if (!compiled.compiled.check(result.output)) issues.push({ code: 'output-schema-mismatch', path: 'output' });
  if ((descriptor.kind === 'read' || descriptor.kind === 'analysis') && result.citations.length === 0) issues.push({ code: 'citations-required', path: 'citations' });
  return issues;
}

export function parseToolDescriptor(input: unknown): ParseResult<ToolDescriptor> {
  const parsed = parseWith(toolDescriptorSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkDescriptorSchemas(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}

export function parseToolResult(input: unknown): ParseResult<ToolResult> {
  const parsed = parseWith(toolResultSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkToolResultParts(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
