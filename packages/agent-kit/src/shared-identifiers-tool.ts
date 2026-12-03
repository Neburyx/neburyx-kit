import type { AnalysisResult, Citation, Finding, JsonObject, ToolResult } from '@neburyx-kit/contracts';
import { AnalysisRegistrationError, AnalysisRequestError, canonicalJson, createLimitBounds, type AnalysisRunner, type LimitSettings } from '@neburyx-kit/graph-analysis';
import { z } from 'zod';
import type { AgentControl } from './offer.ts';
import type { ToolImplementation } from './tool-set.ts';

const NAME = 'shared_identifiers';
const COVERAGE_KEY = 'shared_identifiers.input';
const BASES = ['node', 'value', 'both'] as const;

export type SharedIdentifiersBasis = (typeof BASES)[number];
export interface SharedIdentifiersArgs {
  readonly basis: SharedIdentifiersBasis;
}

/** The roles the host gave its nodes, and the key of the value that links identifier nodes; without a key only node groups are found. */
export interface SharedIdentifiersRoles {
  readonly actorRole: string;
  readonly identifierRole: string;
  readonly valueKey?: string;
}

/** The host's projection for a request, or the code it refused with. */
export type SharedIdentifiersProjection = { readonly ok: true; readonly projection: unknown } | { readonly ok: false; readonly code: string };

export interface SharedIdentifiersToolOptions {
  /** A runner whose registry holds `sharedIdentifiers`. */
  readonly runner: AnalysisRunner;
  /** Builds the projection to analyse, through the host's own gate. */
  readonly project: (args: SharedIdentifiersArgs, control: AgentControl) => Promise<SharedIdentifiersProjection>;
  readonly roles: SharedIdentifiersRoles;
  /** Limits for each run, checked when the tool is made against the ceilings of `runnerLimits`. */
  readonly limits?: Readonly<Record<string, number>>;
  /** The limit settings the runner was built with; the shipped ones when the runner was given none. A limit above a ceiling of the runner would otherwise throw on every run. */
  readonly runnerLimits?: LimitSettings;
  readonly signal?: AbortSignal;
}

export type SharedIdentifiersToolErrorCode = 'invalid-options';

/** Thrown when the tool is built with options it must not serve. The message holds a code and a path, never a value. */
export class SharedIdentifiersToolError extends Error {
  readonly code: SharedIdentifiersToolErrorCode;
  readonly path: string;
  constructor(code: SharedIdentifiersToolErrorCode, path: string) {
    super(`shared identifiers tool refused: ${code} at ${path}`);
    this.name = 'SharedIdentifiersToolError';
    this.code = code;
    this.path = path;
  }
}

const argsSchema = z.strictObject({ basis: z.enum(BASES).optional() });

/** The descriptor of the tool `shared_identifiers`. */
export const sharedIdentifiersDescriptor = {
  name: NAME,
  version: '1.0.0',
  kind: 'analysis',
  costClass: 'medium',
  inputSchema: { type: 'object', properties: { basis: { type: 'string', enum: [...BASES] } }, additionalProperties: false },
  outputSchema: {
    type: 'object',
    properties: {
      groups: {
        type: 'array',
        items: {
          type: 'object',
          properties: { basis: { type: 'string', enum: ['node', 'value'] }, identifiers: { type: 'array', items: { type: 'object' } }, actors: { type: 'array', items: { type: 'object' } }, value: { type: 'string' }, counts: { type: 'array', items: { type: 'object' } } },
          required: ['basis', 'identifiers', 'actors', 'counts'],
          additionalProperties: false,
        },
      },
      skipped: { type: 'array', items: { type: 'object' } },
      valueKeyConfigured: { type: 'boolean' },
    },
    required: ['groups', 'skipped', 'valueKeyConfigured'],
    additionalProperties: false,
  },
} as const;

function checkOptions(options: SharedIdentifiersToolOptions): void {
  const { actorRole, identifierRole, valueKey } = options.roles;
  const named = (value: unknown): boolean => typeof value === 'string' && value !== '';
  if (!named(actorRole)) throw new SharedIdentifiersToolError('invalid-options', 'roles.actorRole');
  if (!named(identifierRole)) throw new SharedIdentifiersToolError('invalid-options', 'roles.identifierRole');
  if (valueKey !== undefined && !named(valueKey)) throw new SharedIdentifiersToolError('invalid-options', 'roles.valueKey');
  try {
    createLimitBounds(options.runnerLimits).resolve(options.limits);
  } catch (error) {
    if (error instanceof AnalysisRequestError || error instanceof AnalysisRegistrationError) throw new SharedIdentifiersToolError('invalid-options', error.path);
    throw error;
  }
}

const isBasisOf = (basis: SharedIdentifiersBasis, finding: Finding): boolean => basis === 'both' || finding.payload['basis'] === basis;

function groupOf(finding: Finding): JsonObject {
  return { ...finding.payload, counts: finding.counts.map((entry) => ({ name: entry.name, count: entry.count })) };
}

function citationsOf(findings: readonly Finding[]): Citation[] {
  const seen = new Set<string>();
  const citations: Citation[] = [];
  for (const finding of findings) {
    for (const ref of finding.evidence) {
      const key = canonicalJson(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({ kind: 'element', ref });
    }
  }
  return findings.length === 0 ? [{ kind: 'coverage', key: COVERAGE_KEY }] : citations;
}

function resultOf(result: AnalysisResult, basis: SharedIdentifiersBasis, configured: boolean): ToolResult {
  const { completion } = result;
  if (completion.status === 'refused') return { status: 'refused', code: completion.code };
  const returned = result.findings.filter((finding) => isBasisOf(basis, finding));
  const output: JsonObject = { groups: returned.map(groupOf), skipped: result.skipped.map((entry) => ({ code: entry.code, count: entry.count })), valueKeyConfigured: configured };
  const parts = { output, citations: citationsOf(returned), coverage: result.input };
  return completion.status === 'complete' ? { status: 'ok', ...parts } : { status: 'partial', ...parts, omitted: completion.notDone.map((entry) => ({ code: entry.code, ...(entry.count === undefined ? {} : { count: entry.count }) })) };
}

/** The tool `shared_identifiers`: the actors that share an identifier node or an identifier value, from the projection the host builds. */
export function createSharedIdentifiersTool(options: SharedIdentifiersToolOptions): ToolImplementation {
  checkOptions(options);
  const { actorRole, identifierRole, valueKey } = options.roles;
  return {
    descriptor: sharedIdentifiersDescriptor,
    description: 'Finds the actors that share an identifier node, or an identifier value, with each group citing its edges. A masked or unavailable value is never grouped. A result with no group is not proof that nothing is shared in the source.',
    schema: argsSchema,
    run: async (raw, control) => {
      const basis = argsSchema.parse(raw).basis ?? 'both';
      const projected = await options.project({ basis }, control);
      if (!projected.ok) return { status: 'failed', code: 'projection-refused' };
      const byValue = basis !== 'node' && valueKey !== undefined;
      const settings = { actorRole, identifierRole, ...(byValue ? { valueKey } : {}) };
      try {
        const result = await options.runner.run({ algorithm: NAME, version: '1.0.0', settings, projection: projected.projection, ...(options.limits === undefined ? {} : { limits: options.limits }), ...(options.signal === undefined ? {} : { signal: options.signal }) });
        return resultOf(result, basis, valueKey !== undefined);
      } catch (error) {
        if (error instanceof AnalysisRequestError && error.code === 'invalid-projection') return { status: 'failed', code: 'invalid-projection' };
        throw error;
      }
    },
  };
}
