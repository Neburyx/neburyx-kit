# Changelog

## Unreleased

- The element retrieval tool: `get_elements` fetches entities and relationships by reference. `GET_ELEMENTS_DESCRIPTOR`, `GET_ELEMENTS_OPERATION` (closed parameters, at most `MAX_REFERENCES` of 25 references, a starting figure), `createGetElementsSpec` with a host recorder for the evidence a result cites, and `getElementsContractCases` in the testing entry.
- Added the framework I/O guard: every `LANGSMITH_*` and `LANGCHAIN_*` variable is deleted from the process environment at load and at each turn unless a host's own switch and the required variables opt in; `runNoTracingEgressTurn` in `./testing`.
- The tool extension mechanism: `createToolSet` (register, replace, wrap and drop tools, host tools beside the starter ones, dispatch IDs apart from names, collisions omitted or aliased), `checkVersionChange`, `catalogueFailures` and the `toolContractFailures` harness in `./testing`.
- The typed read dispatch (`maxPages` defaults to 5 and may not pass 20): `createReadDispatch` (host-fixed operation binding, parameter checks against the operation's closed schema, every read charged to the budget, bounded pages with honestly merged coverage, a read tool built from a spec) and the in-memory `Reader` kit `createMemoryReader` in `./testing`.
- The `expand` read tool (neighbour expansion): `createExpandToolSpec`, `EXPAND_OPERATION` and `EXPAND_TOOL_NAME`, with paging, honest count labels, filters, the reader's facets and a coverage record for an empty result; in `./testing`, `EXPAND_CONTRACT_CASES`, and `expandBehaviourFailures`.
- Added the `find_cycles` tool (`createFindCyclesTool`, `findCyclesDescriptor`) over the cycle finder of `@neburyx-kit/graph-analysis`, and `findCyclesContractCases` in `./testing`; `agent-kit` now depends on `@neburyx-kit/graph-analysis`.
- The `find_paths` read tool (bounded paths between two entities): `createPathToolSpec`, `PATHS_OPERATION` and `PATHS_TOOL_NAME`, with hop and path limits, labelled partial results, valid paths only and a coverage record for an empty result; in `./testing`, `PATH_CONTRACT_CASES` and `pathBehaviourFailures`. A read tool's `toResult` now also receives the model's arguments.
- `screen_list`: a tool of kind `screening` over host-loaded lists, built by `createScreenListTool`, with its descriptor and `SCREEN_LIST_CASES` in `./testing`.
