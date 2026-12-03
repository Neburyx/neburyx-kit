import { parseToolDescriptor, type OperationDescriptor, type ToolDescriptor } from '@neburyx-kit/contracts';
import {
  EXPAND_OPERATION,
  EXPAND_TOOL_NAME,
  GET_ELEMENTS,
  GET_ELEMENTS_OPERATION,
  PATHS_OPERATION,
  PATHS_TOOL_NAME,
  SEARCH_ENTITIES,
  SEARCH_ENTITIES_OPERATION,
  catalogueFailures,
  createExpandToolSpec,
  createFindCyclesTool,
  createFlowSummaryTool,
  createGetElementsSpec,
  createPathToolSpec,
  createRankAndGroupTool,
  createReadDispatch,
  createScreenListTool,
  createSearchEntitiesSpec,
  createSharedIdentifiersTool,
  createTurnBudget,
  type ReadToolSpec,
  type ToolImplementation,
} from '@neburyx-kit/agent-kit';
import { createMemoryReader } from '@neburyx-kit/agent-kit/testing';
import {
  CENTRALITY_ALGORITHMS,
  createAlgorithmRegistry,
  createAnalysisRunner,
  fanInOutWindowed,
  findCycles,
  louvainCommunities,
  rapidMovement,
  sharedIdentifiers,
  type Algorithm,
} from '@neburyx-kit/graph-analysis';
import { buildProjection, elementRef, node, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { generateScreeningSet } from '@neburyx-kit/screening/testing';
import { describe, expect, it, vi } from 'vitest';
import { STARTER_TOOLS } from './support/starter-tools.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ring = buildProjection({ nodes: ['a', 'b', 'c'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a')] });
const runnerOf = (algorithms: readonly Algorithm[]) => createAnalysisRunner({ registry: createAlgorithmRegistry(algorithms) });
const reader = createMemoryReader({});

function viaDispatch(operation: OperationDescriptor, name: string, spec: ReadToolSpec): ToolImplementation {
  const dispatch = createReadDispatch({ operations: [operation], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { [name]: { operation: operation.name } } });
  const tool = dispatch.tool(spec);
  if (tool === undefined) throw new Error(`the tool ${name} was not built`);
  return tool;
}

/** The nine starter tools as a host builds them, over in-memory ports. */
function starterTools(): ToolImplementation[] {
  const recordCoverage = () => 'c1';
  return [
    viaDispatch(EXPAND_OPERATION, EXPAND_TOOL_NAME, createExpandToolSpec({ recordCoverage })),
    viaDispatch(GET_ELEMENTS_OPERATION, GET_ELEMENTS, createGetElementsSpec({ record: () => ({ readKey: 's1', coverageKey: 'c1' }) })),
    viaDispatch(PATHS_OPERATION, PATHS_TOOL_NAME, createPathToolSpec({ recordCoverage })),
    viaDispatch(SEARCH_ENTITIES_OPERATION, SEARCH_ENTITIES, createSearchEntitiesSpec({ searchable: ['alpha'], recordCoverage, pageSize: 5, maxPages: 5 })),
    createFindCyclesTool({ runner: runnerOf([findCycles]), projection: () => ring }),
    createScreenListTool({ lists: [generateScreeningSet({ seed: 4, entries: 10, cases: 0 }).list] }),
    createSharedIdentifiersTool({
      runner: runnerOf([sharedIdentifiers]),
      project: () => Promise.resolve({ ok: true, projection: buildProjection({ nodes: [{ ref: elementRef('a1'), role: 'actor', values: [] }], edges: [] }) }),
      roles: { actorRole: 'actor', identifierRole: 'identifier', valueKey: 'value' },
    }),
    createFlowSummaryTool({ runner: runnerOf([fanInOutWindowed, rapidMovement]), projection: () => ring }),
    createRankAndGroupTool({ runner: runnerOf([...CENTRALITY_ALGORITHMS, louvainCommunities]), projection: () => ring }),
  ];
}

function descriptorOf(name: string): ToolDescriptor {
  const schema = { type: 'object', properties: { item: { type: 'string' } }, required: ['item'], additionalProperties: false };
  const parsed = parseToolDescriptor({ name, version: '1.0.0', kind: 'read', costClass: 'low', inputSchema: schema, outputSchema: schema });
  if (!parsed.ok) throw new Error('the planted descriptor is not valid');
  return parsed.value;
}

const descriptors = (): ToolDescriptor[] =>
  starterTools().map((tool) => {
    const parsed = parseToolDescriptor(tool.descriptor);
    if (!parsed.ok) throw new Error('a starter descriptor is not valid');
    return parsed.value;
  });

describe('the finished starter catalogue', () => {
  it('lists exactly the nine starter tools, with no lookup tool, no checked-answer tool and no name twice', () => {
    expect(STARTER_TOOLS).toHaveLength(9);
    expect(catalogueFailures(descriptors(), { expected: STARTER_TOOLS })).toEqual([]);
    expect(descriptors().map((descriptor) => descriptor.name).sort()).toEqual([...STARTER_TOOLS].sort());
  });

  it.each([
    ['a tenth tool', [...descriptors(), descriptorOf('extra_tool')], { code: 'unexpected', name: 'extra_tool' }],
    ['a missing tool', descriptors().filter((descriptor) => descriptor.name !== 'expand'), { code: 'missing', name: 'expand' }],
    ['a tool named as a lookup', [...descriptors(), descriptorOf('entity_lookup')], { code: 'lookup-tool', name: 'entity_lookup' }],
    ['a tool named answer', [...descriptors(), descriptorOf('answer')], { code: 'answer-tool', name: 'answer' }],
  ])('reports %s', (_label, planted, failure) => {
    expect(catalogueFailures(planted, { expected: STARTER_TOOLS })).toContainEqual(failure);
  });
});
