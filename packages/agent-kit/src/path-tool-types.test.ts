import { parseToolDescriptor, type Coverage, type Reader } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { PATHS_OPERATION, PATHS_TOOL_NAME, PATHS_TYPED_VERSION, createPathToolSpec, createReadDispatch, createToolSet, createTurnBudget, pathsOperationFor, type ToolImplementation } from './index.ts';
import { firstOpenNode } from './open-parameters.ts';
import { PATHS_DEFAULT_MAX_HOPS, PATHS_DEFAULT_MAX_PATHS, PATHS_TOOL_DESCRIPTOR, pathToolDescriptorFor } from './path-tool.ts';
import { pathGraphPaths } from './testing/path-graph.ts';
import { toolContractFailures, pathContractCasesFor } from './testing/index.ts';
import { controlOf } from '../test-support/loop-fixtures.ts';
import { ends } from '../test-support/path-fixtures.ts';
import { coverageOf, scriptedReader } from '../test-support/read-fixtures.ts';

const TYPES = ['owns', 'pays', 'employs'] as const;
const graph = pathGraphPaths();
const page = () => {
  const first = graph[0];
  return { status: 'ok', elements: [...(first?.nodes ?? []), ...(first?.edges ?? [])], coverage: coverageOf(), data: { paths: first === undefined ? [] : [{ nodes: first.nodes.map((item) => item.ref), edges: first.edges.map((item) => item.ref) }] } } as const;
};

function typedHost(reader: Reader, types: readonly string[] = TYPES) {
  const dispatch = createReadDispatch({
    operations: [pathsOperationFor(types)],
    reader,
    budget: createTurnBudget({}),
    signal: new AbortController().signal,
    bindings: { [PATHS_TOOL_NAME]: { operation: PATHS_OPERATION.name } },
    maxPages: 1,
  });
  let recorded = 0;
  const tool = dispatch.tool(createPathToolSpec({ recordCoverage: (_coverage: Coverage) => `c${(recorded += 1)}`, relationshipTypes: types }));
  if (tool === undefined) throw new Error('the find_paths tool was not offered');
  const set = createToolSet();
  set.addStarter(tool);
  let calls = 0;
  return { tool, call: async (args: Record<string, unknown>) => JSON.parse(await set.dispatch({ callId: `call-${(calls += 1)}`, name: PATHS_TOOL_NAME, args }, controlOf())) as { status?: string } };
}

describe('find_paths narrowed by relationship type', () => {
  it('sends the model\'s subset to the reader exactly, under the typed operation version', async () => {
    const reader = scriptedReader([page()]);
    const result = await typedHost(reader).call({ ...ends, relationshipTypes: ['pays'] });
    expect(result.status).toBe('ok');
    expect(reader.requests).toHaveLength(1);
    expect(reader.requests[0]).toMatchObject({ operation: 'find_paths_between', version: PATHS_TYPED_VERSION });
    expect(reader.requests[0]?.parameters).toEqual({ ...ends, maxHops: PATHS_DEFAULT_MAX_HOPS, maxPaths: PATHS_DEFAULT_MAX_PATHS, relationshipTypes: ['pays'] });
  });

  it.each([['omitted', {}], ['empty', { relationshipTypes: [] }]])('sends every allowed type when the list is %s', async (_name, extra) => {
    const reader = scriptedReader([page()]);
    expect((await typedHost(reader).call({ ...ends, ...extra })).status).toBe('ok');
    expect(reader.requests[0]?.parameters).toMatchObject({ relationshipTypes: [...TYPES] });
  });

  it.each([
    ['a value that is not a relationship type at all', { relationshipTypes: ['not-a-type'] }],
    ['a type outside the host\'s list, among allowed ones', { relationshipTypes: ['owns', 'attends'] }],
    ['a type twice', { relationshipTypes: ['owns', 'owns'] }],
    ['a list that is not an array', { relationshipTypes: 'owns' }],
    ['an item that is not a string', { relationshipTypes: [1] }],
    ['an empty string', { relationshipTypes: [''] }],
    ['an extra field', { query: 'x', relationshipTypes: ['owns'] }],
  ])('refuses %s before any read and drops nothing silently', async (_name, extra) => {
    const reader = scriptedReader([page()]);
    const result = await typedHost(reader).call({ ...ends, ...extra });
    expect(result.status).not.toBe('ok');
    expect(reader.requests).toHaveLength(0);
  });

  it('passes the contract cases for its types and each valid case runs to a result that is not a failure', async () => {
    const cases = pathContractCasesFor(TYPES);
    expect(await toolContractFailures(typedHost(scriptedReader([page()])).tool, cases)).toEqual([]);
    for (const input of cases.valid) {
      const { tool } = typedHost(scriptedReader([page()]));
      const parsed = tool.schema.safeParse(input);
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(['ok', 'partial']).toContain((await tool.run(parsed.data, controlOf())).status);
    }
  });

  it('names a replacement that accepts a type outside the list', async () => {
    const wider: ToolImplementation = { ...typedHost(scriptedReader([page()])).tool, schema: typedHost(scriptedReader([page()]), [...TYPES, 'not-one-of-them']).tool.schema };
    expect((await toolContractFailures(wider, pathContractCasesFor(TYPES))).length).toBeGreaterThan(0);
  });

  it('has an operation closed at every depth, with the types as an enum bounded by their number and no query field, and descriptors the contracts accept', () => {
    const operation = pathsOperationFor(TYPES);
    expect(firstOpenNode(operation.parameters)).toBeUndefined();
    expect(JSON.stringify(operation.parameters)).not.toMatch(/query|cypher|sql/iu);
    expect(operation.parameters).toMatchObject({ required: expect.arrayContaining(['relationshipTypes']), properties: { relationshipTypes: { type: 'array', maxItems: TYPES.length, items: { type: 'string', enum: [...TYPES] } } } });
    expect(operation.version).toBe(PATHS_TYPED_VERSION);
    expect(parseToolDescriptor(pathToolDescriptorFor(TYPES)).ok).toBe(true);
    expect(pathToolDescriptorFor(TYPES).inputSchema.properties.relationshipTypes.items.enum).toEqual([...TYPES]);
  });

  it('is unchanged when no types are given', () => {
    expect(createPathToolSpec({ recordCoverage: () => 'c1' }).descriptor).toBe(PATHS_TOOL_DESCRIPTOR);
    expect(JSON.stringify(PATHS_OPERATION.parameters)).not.toContain('relationshipTypes');
  });

  it.each([['no type', []], ['a type twice', ['owns', 'owns']], ['an empty string', ['owns', '']]])('refuses to build a spec with %s', (_name, types) => {
    expect(() => createPathToolSpec({ recordCoverage: () => 'c1', relationshipTypes: types })).toThrow(/invalid-relationship-types/u);
    expect(() => pathsOperationFor(types)).toThrow(/invalid-relationship-types/u);
  });
});
