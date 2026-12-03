import { z } from 'zod';
import { isJsonValue, parseWith, type JsonValue, type ParseResult, type SemanticIssue } from '@neburyx-kit/contracts';

export const EVAL_FORMAT_VERSION = 1;
export const MAX_CASES = 100000;
export const ID_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$';
export const EXPECTATION_KINDS = ['value', 'refusal', 'ranking'] as const;
export type ExpectationKind = (typeof EXPECTATION_KINDS)[number];

const idSchema = z.string().regex(new RegExp(ID_PATTERN));
const jsonValueSchema = z.custom<JsonValue>((value) => isJsonValue(value), { message: 'not a JSON value' });
const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

export const expectationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('value'), value: jsonValueSchema }),
  z.strictObject({ kind: z.literal('refusal'), causes: z.array(z.string().min(1)).min(1).optional() }),
  z.strictObject({ kind: z.literal('ranking'), k: z.number().int().min(1), relevant: z.array(idSchema) }),
]);
export type Expectation = z.infer<typeof expectationSchema>;

const inputCaseSchema = z.strictObject({ id: idSchema, input: jsonObjectSchema });
export const evalInputsSchema = z.strictObject({
  formatVersion: z.literal(EVAL_FORMAT_VERSION),
  setId: idSchema,
  cases: z.array(inputCaseSchema).max(MAX_CASES),
});
export type EvalInputs = z.infer<typeof evalInputsSchema>;
export type EvalInputCase = z.infer<typeof inputCaseSchema>;

const caseLabelSchema = z.strictObject({
  caseId: idSchema,
  group: z.string().min(1).optional(),
  slices: z.array(z.string()).optional(),
  expect: expectationSchema,
});
export const evalLabelsSchema = z.strictObject({
  formatVersion: z.literal(EVAL_FORMAT_VERSION),
  setId: idSchema,
  labels: z.array(caseLabelSchema).max(MAX_CASES),
});
export type EvalLabels = z.infer<typeof evalLabelsSchema>;
export type CaseLabel = z.infer<typeof caseLabelSchema>;

export const parseEvalInputs = (input: unknown): ParseResult<EvalInputs> => parseWith(evalInputsSchema, input);
export const parseEvalLabels = (input: unknown): ParseResult<EvalLabels> => parseWith(evalLabelsSchema, input);

/** The index of every value that repeats an earlier one. */
function repeats(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const found: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) found.push(index);
    seen.add(value);
  });
  return found;
}

export function checkEvalInputs(value: EvalInputs): readonly SemanticIssue[] {
  return repeats(value.cases.map((item) => item.id)).map((index) => ({ code: 'duplicate-case-id', path: `cases.${index}.id` }));
}

export function checkEvalLabels(value: EvalLabels): readonly SemanticIssue[] {
  const issues: SemanticIssue[] = repeats(value.labels.map((item) => item.caseId)).map((index) => ({ code: 'duplicate-case-id', path: `labels.${index}.caseId` }));
  value.labels.forEach((label, index) => {
    if (label.expect.kind === 'ranking') {
      for (const repeat of repeats(label.expect.relevant)) issues.push({ code: 'duplicate-relevant-id', path: `labels.${index}.expect.relevant.${repeat}` });
    }
    const seen = new Set<string>();
    (label.slices ?? []).forEach((name, at) => {
      if (name === '') issues.push({ code: 'empty-slice', path: `labels.${index}.slices.${at}` });
      else if (seen.has(name)) issues.push({ code: 'duplicate-slice', path: `labels.${index}.slices.${at}` });
      seen.add(name);
    });
  });
  return issues;
}
