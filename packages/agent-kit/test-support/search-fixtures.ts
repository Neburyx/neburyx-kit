import type { Coverage } from '@neburyx-kit/contracts';
import { SEARCH_ENTITIES, SEARCH_ENTITIES_OPERATION, createReadDispatch, createSearchEntitiesSpec, createToolSet, createTurnBudget, type Budget } from '../src/index.ts';
import { createMemoryReader, type MemoryOperation } from '../src/testing/index.ts';
import type { Reader, ToolResult } from '@neburyx-kit/contracts';
import { parseToolResult } from '@neburyx-kit/contracts';
import { controlOf } from './loop-fixtures.ts';

export const SEARCHABLE = ['alpha', 'beta'] as const;

export const memoryFor = (serve: MemoryOperation) => createMemoryReader({ [SEARCH_ENTITIES]: serve });

/** Coverage keys of the form a checked answer reads, unique across calls. */
export function coverageStore() {
  const stored: Coverage[] = [];
  return { stored, recordCoverage: (coverage: Coverage) => { stored.push(coverage); return `c${stored.length}`; } };
}

export interface SearchSetup {
  readonly reader: Reader;
  readonly budget?: Budget;
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly recordCoverage?: (coverage: Coverage) => string;
}

export function searchSetup({ reader, budget = createTurnBudget({}), pageSize = 5, maxPages = 5, recordCoverage = coverageStore().recordCoverage }: SearchSetup) {
  const dispatch = createReadDispatch({ operations: [SEARCH_ENTITIES_OPERATION], reader, budget, signal: new AbortController().signal, bindings: { [SEARCH_ENTITIES]: { operation: SEARCH_ENTITIES } }, pageSize, maxPages });
  const tool = dispatch.tool(createSearchEntitiesSpec({ searchable: SEARCHABLE, recordCoverage, pageSize, maxPages }));
  if (tool === undefined) throw new Error('the tool was not built');
  const set = createToolSet();
  set.addStarter(tool);
  const call = async (args: Readonly<Record<string, unknown>>): Promise<ToolResult> => {
    const parsed = parseToolResult(JSON.parse(await set.dispatch({ callId: 'c', name: SEARCH_ENTITIES, args }, controlOf())));
    if (!parsed.ok) throw new Error('not a tool result');
    return parsed.value;
  };
  return { set, tool, call };
}
