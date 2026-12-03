import type { Coverage, OperationDescriptor, Reader } from '@neburyx-kit/contracts';
import { PATHS_OPERATION, PATHS_TOOL_NAME, createPathToolSpec, createReadDispatch, createToolSet, createTurnBudget, type ReadToolSpec, type ToolImplementation, type ToolSet } from '../src/index.ts';
import { PATH_END, PATH_START } from '../src/testing/path-graph.ts';
import { controlOf } from './loop-fixtures.ts';

export interface PathHost {
  readonly set: ToolSet;
  readonly recorded: { key: string; coverage: Coverage }[];
  /** Dispatches one `find_paths` call as the model would and returns the parsed text of the result. */
  call(args: Record<string, unknown>): Promise<unknown>;
}

export interface PathHostOptions {
  readonly maxPages?: number;
  readonly pageSize?: number;
  readonly reads?: number;
  readonly extraOperations?: readonly OperationDescriptor[];
}

/** A host that registered the operation, bound `find_paths`, and gave the tool to a tool set; each empty result is recorded under the next key `c<n>`. */
export function pathHost(reader: Reader, options: PathHostOptions = {}): PathHost {
  const recorded: { key: string; coverage: Coverage }[] = [];
  const dispatch = createReadDispatch({
    operations: [PATHS_OPERATION, ...(options.extraOperations ?? [])],
    reader,
    budget: createTurnBudget(options.reads === undefined ? {} : { reads: options.reads }),
    signal: new AbortController().signal,
    bindings: { [PATHS_TOOL_NAME]: { operation: PATHS_OPERATION.name } },
    maxPages: options.maxPages ?? 1,
    ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }),
  });
  const tool = dispatch.tool(createPathToolSpec({ recordCoverage: (coverage) => { const key = `c${recorded.length + 1}`; recorded.push({ key, coverage }); return key; } }));
  const set = createToolSet();
  if (tool !== undefined) set.addStarter(tool);
  let calls = 0;
  return { set, recorded, call: async (args) => JSON.parse(await set.dispatch({ callId: `call-${(calls += 1)}`, name: PATHS_TOOL_NAME, args }, controlOf())) };
}

/** The shipped `find_paths` tool over a reader, with the host's page limits; each empty result is recorded under the next key `c<n>`. */
export function pathToolFor(reader: Reader, limits: { readonly maxPages: number; readonly pageSize: number }, change: (spec: ReadToolSpec) => ReadToolSpec = (spec) => spec): ToolImplementation {
  let recorded = 0;
  const dispatch = createReadDispatch({ operations: [PATHS_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { [PATHS_TOOL_NAME]: { operation: PATHS_OPERATION.name } }, ...limits });
  const tool = dispatch.tool(change(createPathToolSpec({ recordCoverage: () => `c${(recorded += 1)}` })));
  if (tool === undefined) throw new Error('the find_paths tool was not offered');
  return tool;
}

export const ends = { from: PATH_START, to: PATH_END };
