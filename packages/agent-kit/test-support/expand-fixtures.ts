import { parseToolResult, type Coverage, type OperationDescriptor, type Reader, type ToolResult } from '@neburyx-kit/contracts';
import { EXPAND_OPERATION, EXPAND_TOOL_NAME, createExpandToolSpec, createReadDispatch, createToolSet, createTurnBudget, type ToolImplementation, type ToolSet } from '../src/index.ts';
import { GRAPH_HUB } from '../src/testing/expand-graph.ts';
import { controlOf } from './loop-fixtures.ts';

export interface ExpandHost {
  readonly set: ToolSet;
  readonly recorded: { key: string; coverage: Coverage }[];
  /** Dispatches one `expand` call as the model would and returns the parsed text of the result. */
  call(args: Record<string, unknown>): Promise<unknown>;
}

export interface HostOptions {
  readonly maxPages?: number;
  readonly pageSize?: number;
  readonly reads?: number;
  readonly extraOperations?: readonly OperationDescriptor[];
}

/** A host that registered the operation, bound `expand`, and gave the tool to a tool set; each empty result is recorded under the next key `c<n>`. */
export function expandHost(reader: Reader, options: HostOptions = {}): ExpandHost {
  const recorded: { key: string; coverage: Coverage }[] = [];
  const dispatch = createReadDispatch({
    operations: [EXPAND_OPERATION, ...(options.extraOperations ?? [])],
    reader,
    budget: createTurnBudget(options.reads === undefined ? {} : { reads: options.reads }),
    signal: new AbortController().signal,
    bindings: { [EXPAND_TOOL_NAME]: { operation: EXPAND_OPERATION.name } },
    maxPages: options.maxPages ?? 2,
    ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }),
  });
  const tool = dispatch.tool(createExpandToolSpec({ recordCoverage: (coverage) => { const key = `c${recorded.length + 1}`; recorded.push({ key, coverage }); return key; } }));
  const set = createToolSet();
  let calls = 0;
  if (tool !== undefined) set.addStarter(tool);
  return { set, recorded, call: async (args) => JSON.parse(await set.dispatch({ callId: `call-${(calls += 1)}`, name: EXPAND_TOOL_NAME, args }, controlOf())) };
}

export const hub = GRAPH_HUB;

export function resultOf(value: unknown): ToolResult {
  const parsed = parseToolResult(value);
  if (!parsed.ok) throw new Error('not a tool result');
  return parsed.value;
}

export function okOf(value: unknown): Extract<ToolResult, { status: 'ok' }> {
  const result = resultOf(value);
  if (result.status !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(value)}`);
  return result;
}

export function partialOf(value: unknown): Extract<ToolResult, { status: 'partial' }> {
  const result = resultOf(value);
  if (result.status !== 'partial') throw new Error(`expected partial, got ${JSON.stringify(value)}`);
  return result;
}

export const listOf = (output: Record<string, unknown>, field: string): unknown[] => {
  const list = output[field];
  return Array.isArray(list) ? list : [];
};

export const refsOf = (value: unknown, field: 'neighbours' | 'edges'): string[] => {
  const result = resultOf(value);
  if (result.status !== 'ok' && result.status !== 'partial') return [];
  const list = result.output[field];
  return Array.isArray(list) ? list.map((entry) => (typeof entry === 'object' && entry !== null && 'ref' in entry ? JSON.stringify(entry.ref) : '')) : [];
};

/** The shipped `expand` tool over a reader, with the host's page limits; each empty result is recorded under the next key `c<n>`. */
export function expandToolFor(reader: Reader, limits: { readonly maxPages: number; readonly pageSize: number }): ToolImplementation {
  let recorded = 0;
  const dispatch = createReadDispatch({ operations: [EXPAND_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { [EXPAND_TOOL_NAME]: { operation: EXPAND_OPERATION.name } }, ...limits });
  const tool = dispatch.tool(createExpandToolSpec({ recordCoverage: () => `c${(recorded += 1)}` }));
  if (tool === undefined) throw new Error('the expand tool was not offered');
  return tool;
}
