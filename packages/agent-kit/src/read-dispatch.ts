import { createOperationRegistry, type Coverage, parseReadResult, parseToolDescriptor, type OperationDescriptor, type OperationRegistry, type ReadRequest, type ReadResult, type Reader, type ToolResult } from '@neburyx-kit/contracts';
import type { ZodObject, ZodRawShape } from 'zod';
import type { Budget } from './budget.ts';
import { mergeCoverage } from './coverage-merge.ts';
import { firstOpenNode } from './open-parameters.ts';
import type { ToolImplementation } from './tool-set.ts';

export const READS = 'reads';
/** How many pages one read follows when the host sets no `maxPages`: a starting figure. */
export const DEFAULT_MAX_PAGES = 5;
/** The most pages one read may follow: a host may lower `maxPages`, never raise it past this. A starting figure. */
export const MAX_PAGES_CEILING = 20;
export const NO_BINDING_CODE = 'no-binding';
export const NO_OPERATION_CODE = 'no-operation';
export const BUDGET_CODE = 'budget';
export const INVALID_READ_RESULT_CODE = 'invalid-read-result';
export const SCOPE_CHANGED_CODE = 'coverage-scope-changed';

export type ReadDispatchErrorCode = 'open-parameters' | 'ambiguous-version' | 'invalid-limit';

/** Thrown when the dispatch is built with something it must not serve. The message holds the code, the operation and a path, never a value. */
export class ReadDispatchError extends Error {
  readonly code: ReadDispatchErrorCode;
  readonly operation: string;
  readonly path: string;
  constructor(code: ReadDispatchErrorCode, operation: string, path = '') {
    super(`read dispatch refused: ${code}${operation === '' ? '' : ` for ${operation}`}${path === '' ? '' : ` at ${path}`}`);
    this.name = 'ReadDispatchError';
    this.code = code;
    this.operation = operation;
    this.path = path;
  }
}

/** The operation a read tool is bound to; without a `version` the operation must have only one. */
export interface ReadBinding {
  readonly operation: string;
  readonly version?: string;
}

export interface ReadDispatchOptions {
  readonly operations: readonly OperationDescriptor[];
  /** The host's gate: it answers each request. */
  readonly reader: Reader;
  readonly budget: Budget;
  readonly signal: AbortSignal;
  /** Read tool name to its operation, fixed by the host. */
  readonly bindings: Readonly<Record<string, ReadBinding>>;
  /** How many pages one read may follow: a whole number from 1 to `MAX_PAGES_CEILING`. Defaults to `DEFAULT_MAX_PAGES`. */
  readonly maxPages?: number;
  readonly pageSize?: number;
  readonly deadlineMs?: number;
}

export interface ReadOptions {
  readonly continuation?: string;
}

/**
 * What a tool feature gives to build a read tool: its descriptor, what the model reads, the schema of its arguments, how they become the operation's parameters and how a read becomes its result.
 * `toContinuation` may hand the reader a continuation taken from the model's arguments, so a reader must refuse one it did not issue for that operation and those parameters.
 */
export interface ReadToolSpec {
  readonly descriptor: unknown;
  readonly description: string;
  readonly schema: ZodObject<ZodRawShape>;
  readonly toParameters: (args: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;
  readonly toContinuation?: (args: Readonly<Record<string, unknown>>) => string | undefined;
  readonly toResult: (read: Extract<ReadResult, { status: 'ok' | 'partial' }>, args: Readonly<Record<string, unknown>>) => ToolResult;
}

export interface ReadDispatch {
  /** Reads through the operation the tool is bound to. A refused read, a read that failed or a read that stopped says so in its result; a reader that rejects rejects. */
  readThrough(tool: string, parameters: unknown, options?: ReadOptions): Promise<ReadResult>;
  /** The tool for a spec, or `undefined` when its tool has no matching operation, so it is not offered. */
  tool(spec: ReadToolSpec): ToolImplementation | undefined;
}

type Page = Extract<ReadResult, { status: 'ok' | 'partial' }>;
interface Resolved {
  readonly operation: string;
  readonly version: string;
}

const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1;
const refused = (code: string): ReadResult => ({ status: 'refused', code });
const failed = (code: string): ReadResult => ({ status: 'failed', code });

function resolve(binding: ReadBinding, operations: readonly OperationDescriptor[]): Resolved | undefined {
  const versions = operations.filter((operation) => operation.name === binding.operation).map((operation) => operation.version);
  if (binding.version !== undefined) return versions.includes(binding.version) ? { operation: binding.operation, version: binding.version } : undefined;
  const [only, ...more] = versions;
  if (only === undefined) return undefined;
  if (more.length > 0) throw new ReadDispatchError('ambiguous-version', binding.operation);
  return { operation: binding.operation, version: only };
}

function checkLimits(options: ReadDispatchOptions): void {
  const limits: readonly (readonly [string, number | undefined])[] = [['pageSize', options.pageSize], ['deadlineMs', options.deadlineMs]];
  for (const [name, limit] of limits) {
    if (limit !== undefined && !isWhole(limit)) throw new ReadDispatchError('invalid-limit', '', name);
  }
  const { maxPages } = options;
  if (maxPages !== undefined && (!isWhole(maxPages) || maxPages > MAX_PAGES_CEILING)) throw new ReadDispatchError('invalid-limit', '', 'maxPages');
}

/** A read the page limit stopped with more left cannot report an exact count of what is left: it becomes a lower bound of the same value. */
function limitedCoverage(coverage: Coverage, limited: boolean): Coverage {
  const { notRetrieved } = coverage;
  if (!limited || notRetrieved.quality !== 'exact') return coverage;
  return { ...coverage, notRetrieved: { ...notRetrieved, quality: 'lowerBound' } };
}

/** The merged result of the pages read so far: a single page as it came (unless the page limit stopped it with more left), several with their coverage merged and their elements in order. */
function merged(pages: readonly Page[], end: { readonly notRead?: Extract<ReadResult, { status: 'partial' }>['notRead']; readonly continuation?: string; readonly limited?: boolean }): ReadResult {
  const [only] = pages;
  const last = pages[pages.length - 1];
  if (only === undefined || last === undefined) throw new Error('no page to return');
  const shared = pages.length === 1 && end.notRead === undefined && end.limited !== true && end.continuation === last.continuation ? only : undefined;
  if (shared !== undefined) return shared;
  const body = {
    elements: pages.flatMap((page) => page.elements),
    coverage: limitedCoverage(mergeCoverage(pages.map((page) => page.coverage)), end.limited === true),
    ...(end.continuation === undefined ? {} : { continuation: end.continuation }),
    ...(pages.length === 1 && only.data !== undefined ? { data: only.data } : {}),
  };
  return end.notRead === undefined ? { status: 'ok', ...body } : { status: 'partial', ...body, notRead: end.notRead };
}

/** An empty-handed stop after at least one page: what was read, and where to resume. */
const stopped = (pages: readonly Page[], code: string, resumeFrom: string | undefined): ReadResult => merged(pages, { notRead: [{ code }], ...(resumeFrom === undefined ? {} : { continuation: resumeFrom }) });

/**
 * Builds the typed read dispatch of one turn. Each read tool is bound by the host to one registered operation; a request is made of that operation, the parameters a tool produced and the host's
 * limits, and nothing a model wrote. Parameters are checked against the operation's schema before the reader is asked, every request to the reader is charged to the budget, and what the reader
 * returns is checked against the contract.
 */
export function createReadDispatch(options: ReadDispatchOptions): ReadDispatch {
  checkLimits(options);
  const registry: OperationRegistry = createOperationRegistry(options.operations);
  const resolved = new Map<string, Resolved | undefined>();
  for (const [tool, binding] of Object.entries(options.bindings)) {
    const target = resolve(binding, options.operations);
    resolved.set(tool, target);
    const descriptor = target === undefined ? undefined : options.operations.find((operation) => operation.name === target.operation && operation.version === target.version);
    const open = descriptor === undefined ? undefined : firstOpenNode(descriptor.parameters);
    if (open !== undefined) throw new ReadDispatchError('open-parameters', binding.operation, open);
  }
  const limits = options.pageSize === undefined && options.deadlineMs === undefined ? {} : { limits: { ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }), ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }) } };

  async function readThrough(tool: string, parameters: unknown, read: ReadOptions = {}): Promise<ReadResult> {
    if (!resolved.has(tool)) return refused(NO_BINDING_CODE);
    const target = resolved.get(tool);
    if (target === undefined) return refused(NO_OPERATION_CODE);
    const request = (continuation: string | undefined): unknown => ({ operation: target.operation, version: target.version, parameters, ...limits, ...(continuation === undefined ? {} : { continuation }) });
    const checked = registry.check(request(read.continuation));
    if (!checked.ok) return refused(checked.code);
    const pages: Page[] = [];
    let resumeFrom = read.continuation;
    let next: ReadRequest = checked.request;
    for (;;) {
      const first = pages.length === 0;
      if (!options.budget.spend(READS).ok) return first ? refused(BUDGET_CODE) : stopped(pages, BUDGET_CODE, resumeFrom);
      const parsed = parseReadResult(await options.reader.read(next, options.signal));
      if (!parsed.ok) return first ? failed(INVALID_READ_RESULT_CODE) : stopped(pages, INVALID_READ_RESULT_CODE, resumeFrom);
      const page = parsed.value;
      if (page.status === 'refused' || page.status === 'failed') return first ? page : stopped(pages, page.code, resumeFrom);
      const [firstPage] = pages;
      if (firstPage !== undefined && page.coverage.scope !== firstPage.coverage.scope) return stopped(pages, SCOPE_CHANGED_CODE, resumeFrom);
      pages.push(page);
      if (page.status === 'partial') return merged(pages, { notRead: page.notRead, ...(page.continuation === undefined ? {} : { continuation: page.continuation }) });
      if (page.continuation === undefined || pages.length >= (options.maxPages ?? DEFAULT_MAX_PAGES) || page.coverage.uncounted > 0) return merged(pages, { ...(page.continuation === undefined ? {} : { continuation: page.continuation, ...(page.coverage.uncounted === 0 && pages.length >= (options.maxPages ?? DEFAULT_MAX_PAGES) ? { limited: true } : {}) }) });
      resumeFrom = page.continuation;
      const following = registry.check(request(resumeFrom));
      if (!following.ok) return stopped(pages, following.code, resumeFrom);
      next = following.request;
    }
  }

  return {
    readThrough,
    tool(spec) {
      const descriptor = parseToolDescriptor(spec.descriptor);
      if (!descriptor.ok || resolved.get(descriptor.value.name) === undefined) return undefined;
      const name = descriptor.value.name;
      return {
        descriptor: spec.descriptor,
        description: spec.description,
        schema: spec.schema,
        run: async (args) => {
          const continuation = spec.toContinuation?.(args);
          const read = await readThrough(name, spec.toParameters(args), continuation === undefined ? {} : { continuation });
          return read.status === 'refused' || read.status === 'failed' ? { status: read.status, code: read.code } : spec.toResult(read, args);
        },
      };
    },
  };
}
