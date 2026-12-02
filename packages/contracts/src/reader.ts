import { z } from 'zod';
import { checkCoverage, coverageSchema } from './coverage.ts';
import { checkCountInstants } from './count.ts';
import { isJsonValue, jsonObjectSchema } from './json.ts';
import { checkEmbeddedSchema, compileEmbeddedSchema, type CompiledSchema } from './json-schema-subset.ts';
import { parseWith, type ParseResult } from './parse.ts';
import { checkEdge, edgeSchema } from './projection.ts';
import type { SemanticIssue } from './shapes.ts';
import { nameSchema, semverSchema, stableCodeSchema } from './tool.ts';
import { checkNode, nodeSchema } from './values.ts';
import { countLabelSchema } from './count.ts';

const wholeNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const requestShape = <P extends z.ZodType>(parameters: P) =>
  z.strictObject({
    operation: nameSchema,
    version: semverSchema.optional(),
    parameters,
    limits: z.strictObject({ pageSize: wholeNumber.optional(), deadlineMs: wholeNumber.optional() }).optional(),
    continuation: z.string().min(1).optional(),
  });

/**
 * What a `Reader` is asked: a registered operation by name, typed parameters, optional limits (`deadlineMs` in milliseconds) and an opaque continuation.
 * There is no field for query text, so none can reach a source through this shape.
 */
export const readRequestSchema = requestShape(jsonObjectSchema);
export type ReadRequest = z.infer<typeof readRequestSchema>;

const elementSchema = z.union([nodeSchema, edgeSchema]);
const notReadSchema = z.array(z.strictObject({ code: stableCodeSchema, count: countLabelSchema.optional() })).min(1);

const pageFields = { elements: z.array(elementSchema), coverage: coverageSchema, continuation: z.string().min(1).optional(), data: jsonObjectSchema.optional() };

/** What a `Reader` returns: `ok`, `partial` (with what was not read), `refused` or `failed` (a code and no elements). */
export const readResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), ...pageFields }),
  z.strictObject({ status: z.literal('partial'), ...pageFields, notRead: notReadSchema }),
  z.strictObject({ status: z.literal('refused'), code: stableCodeSchema }),
  z.strictObject({ status: z.literal('failed'), code: stableCodeSchema }),
]);
export type ReadResult = z.infer<typeof readResultSchema>;

/** The rules on a page: its coverage, each node and edge it holds, and the count of what was not read; a partial result that stopped on its budget must say where to resume. */
export function checkReadResult(result: ReadResult): SemanticIssue[] {
  if (result.status !== 'ok' && result.status !== 'partial') return [];
  const issues: SemanticIssue[] = checkCoverage(result.coverage).map((issue) => ({ code: issue.code, path: `coverage.${issue.path}` }));
  result.elements.forEach((element, index) => {
    const found = 'direction' in element ? checkEdge(element) : checkNode(element);
    issues.push(...found.map((issue) => ({ code: issue.code, path: `elements.${index}.${issue.path}` })));
  });
  if (result.status === 'partial') {
    issues.push(...checkCountInstants(result.notRead, 'notRead'));
    if (result.notRead.some((entry) => entry.code === 'budget') && result.continuation === undefined) issues.push({ code: 'budget-without-continuation', path: 'continuation' });
  }
  return issues;
}

export const parseReadRequest = (input: unknown): ParseResult<ReadRequest> => parseWith(readRequestSchema, input);

export function parseReadResult(input: unknown): ParseResult<ReadResult> {
  const parsed = parseWith(readResultSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkReadResult(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}

/**
 * The port a source adapter implements. A host holds dispatch, authorization, budgets and audit; refusing a model's choice of operation is the host's.
 * An implementation rejects when `signal` is aborted.
 */
export interface Reader {
  read(request: ReadRequest, signal: AbortSignal): Promise<ReadResult>;
}

/** An operation a registry may serve: its name and version, and the JSON Schema of its parameters (an object schema in the supported subset). */
export const operationDescriptorSchema = z.strictObject({ name: nameSchema, version: semverSchema, parameters: jsonObjectSchema });
export type OperationDescriptor = z.infer<typeof operationDescriptorSchema>;

export type RegistrationErrorCode = 'invalid-operation' | 'duplicate-operation' | 'invalid-schema' | 'unsupported-schema';

/** Thrown when a registry is created with an operation it cannot serve. The message holds the code and a path, never a value. */
export class RegistrationError extends Error {
  readonly code: RegistrationErrorCode;
  readonly path: string;
  constructor(code: RegistrationErrorCode, path: string) {
    super(`operation registration failed: ${code} at ${path === '' ? 'the operation' : path}`);
    this.name = 'RegistrationError';
    this.code = code;
    this.path = path;
  }
}

export type CheckCode = 'invalid-request' | 'unregistered-operation' | 'invalid-parameters';

export type CheckResult = { readonly ok: true; readonly request: ReadRequest } | { readonly ok: false; readonly code: CheckCode; readonly path: string };

export interface OperationRegistry {
  /** Checks a request before any dispatch: its shape, then that its operation (and version) is registered, then its parameters. */
  check(request: unknown): CheckResult;
}

const looseRequest = requestShape(z.record(z.string(), z.unknown()));

const fail = (code: CheckCode, path: string): CheckResult => ({ ok: false, code, path });

export function createOperationRegistry(descriptors: readonly OperationDescriptor[]): OperationRegistry {
  const byName = new Map<string, Map<string, CompiledSchema>>();
  descriptors.forEach((descriptor, index) => {
    const at = `operations.${index}`;
    if (!operationDescriptorSchema.safeParse(descriptor).success) throw new RegistrationError('invalid-operation', at);
    const issues = checkEmbeddedSchema(descriptor.parameters);
    const first = issues[0];
    if (first !== undefined) throw new RegistrationError(first.code, `${at}.parameters.${first.path}`);
    const compiled = compileEmbeddedSchema(descriptor.parameters);
    if (!compiled.ok) throw new RegistrationError('invalid-schema', `${at}.parameters`);
    const versions = byName.get(descriptor.name) ?? new Map<string, CompiledSchema>();
    if (versions.has(descriptor.version)) throw new RegistrationError('duplicate-operation', at);
    versions.set(descriptor.version, compiled.compiled);
    byName.set(descriptor.name, versions);
  });
  return {
    check(input) {
      const shape = looseRequest.safeParse(input);
      if (!shape.success) return fail('invalid-request', shape.error.issues[0]?.path.map(String).join('.') ?? '');
      const request = shape.data;
      const versions = byName.get(request.operation);
      if (versions !== undefined && request.version === undefined && versions.size > 1) return fail('invalid-request', 'version');
      if (versions === undefined) return fail('unregistered-operation', 'operation');
      const version = request.version ?? versions.keys().next().value;
      const compiled = version === undefined ? undefined : versions.get(version);
      if (compiled === undefined) return fail('unregistered-operation', 'version');
      if (!isJsonValue(request.parameters)) return fail('invalid-parameters', 'parameters');
      const failing = compiled.firstIssuePath(request.parameters);
      if (failing !== undefined) return fail('invalid-parameters', failing === '' ? 'parameters' : `parameters.${failing}`);
      const typed = readRequestSchema.safeParse(input);
      return typed.success ? { ok: true, request: typed.data } : fail('invalid-parameters', 'parameters');
    },
  };
}
