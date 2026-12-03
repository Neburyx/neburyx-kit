// Run from the installed tarball: every entry loads and the contract cases of all nine starter tools pass over small in-memory inputs.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
const kit = await import('@neburyx-kit/agent-kit');
const testing = await import('@neburyx-kit/agent-kit/testing');
const analysis = await import('@neburyx-kit/graph-analysis');
const analysisTesting = await import('@neburyx-kit/graph-analysis/testing');

const screeningTesting = await import('@neburyx-kit/screening/testing');
const { buildProjection, node, storedEdge, elementRef } = analysisTesting;
const ring = buildProjection({ nodes: ['a', 'b', 'c'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a')] });
const runnerOf = (algorithms) => analysis.createAnalysisRunner({ registry: analysis.createAlgorithmRegistry(algorithms) });
const clean = async (name, tool, cases) => step(`contract cases of ${name}`, async () => {
  const failures = await testing.toolContractFailures(tool, cases);
  if (failures.length !== 0) throw new Error('failures');
});
const memory = (operation, page) => testing.createMemoryReader({ [operation]: () => ({ pages: [page] }) });
const page = { elements: [{ ref: { sourceId: 'fixture', entityType: 'thing', stableId: 'a' }, values: [] }], coverage: { scope: 'page', retrieved: { quality: 'exact', value: 1, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 } };
const evidence = { record: () => ({ readKey: 's1', coverageKey: 'c1' }) };
const dispatchOf = (operation, name, reader) => kit.createReadDispatch({ operations: [operation], reader, budget: kit.createTurnBudget({}), signal: new AbortController().signal, bindings: { [name]: { operation: operation.name } } });

await step('entries', async () => {
  if (typeof kit.createToolSet !== 'function' || typeof testing.toolContractFailures !== 'function') throw new Error('missing');
});
await clean('find_cycles', kit.createFindCyclesTool({ runner: runnerOf([analysis.findCycles]), projection: () => ring }), testing.findCyclesContractCases);
await clean('rank_and_group', kit.createRankAndGroupTool({ runner: runnerOf([...analysis.CENTRALITY_ALGORITHMS, analysis.louvainCommunities]), projection: () => ring }), testing.rankAndGroupContractCases);
await clean('flow_summary', kit.createFlowSummaryTool({ runner: runnerOf([analysis.fanInOutWindowed, analysis.rapidMovement]), projection: () => ring }), testing.flowSummaryContractCases);
await clean(
  'shared_identifiers',
  kit.createSharedIdentifiersTool({
    runner: runnerOf([analysis.sharedIdentifiers]),
    project: () => Promise.resolve({ ok: true, projection: buildProjection({ nodes: [{ ref: elementRef('a1'), role: 'actor', values: [] }, { ref: elementRef('i1'), role: 'identifier', values: [] }], edges: [storedEdge('e1', 'a1', 'i1')] }) }),
    roles: { actorRole: 'actor', identifierRole: 'identifier', valueKey: 'value' },
  }),
  testing.sharedIdentifiersContractCases,
);
await clean('screen_list', kit.createScreenListTool({ lists: [screeningTesting.generateScreeningSet({ seed: 4, entries: 50, cases: 0 }).list] }), testing.SCREEN_LIST_CASES);
await step('contract cases of get_elements', async () => {
  const tool = dispatchOf(kit.GET_ELEMENTS_OPERATION, kit.GET_ELEMENTS, memory(kit.GET_ELEMENTS, page)).tool(kit.createGetElementsSpec(evidence));
  if (tool === undefined) throw new Error('not built');
  if ((await testing.toolContractFailures(tool, testing.getElementsContractCases)).length !== 0) throw new Error('failures');
});
await step('contract cases of search_entities', async () => {
  const tool = dispatchOf(kit.SEARCH_ENTITIES_OPERATION, kit.SEARCH_ENTITIES, memory(kit.SEARCH_ENTITIES, page)).tool(kit.createSearchEntitiesSpec({ searchable: ['alpha', 'beta'], recordCoverage: () => 'c1', pageSize: 5, maxPages: 5 }));
  if (tool === undefined) throw new Error('not built');
  if ((await testing.toolContractFailures(tool, testing.searchEntitiesContractCases(['alpha', 'beta']))).length !== 0) throw new Error('failures');
});
const emptyPage = { elements: [], coverage: { scope: 'page', retrieved: { quality: 'exact', value: 0, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 } };
await step('contract cases of expand', async () => {
  const tool = dispatchOf(kit.EXPAND_OPERATION, kit.EXPAND_TOOL_NAME, memory(kit.EXPAND_OPERATION.name, emptyPage)).tool(kit.createExpandToolSpec({ recordCoverage: () => 'c1' }));
  if (tool === undefined) throw new Error('not built');
  if ((await testing.toolContractFailures(tool, testing.EXPAND_CONTRACT_CASES)).length !== 0) throw new Error('failures');
});
await step('contract cases of find_paths', async () => {
  const tool = dispatchOf(kit.PATHS_OPERATION, kit.PATHS_TOOL_NAME, memory(kit.PATHS_OPERATION.name, emptyPage)).tool(kit.createPathToolSpec({ recordCoverage: () => 'c1' }));
  if (tool === undefined) throw new Error('not built');
  if ((await testing.toolContractFailures(tool, testing.PATH_CONTRACT_CASES)).length !== 0) throw new Error('failures');
});
