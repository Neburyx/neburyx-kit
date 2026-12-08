# Changelog

## Unreleased

## 0.6.0 - 2026-12-07

### Changed

- `flow_summary` 1.1.0: the window takes an open start or an open end (at least one end is required; a missing end is sent to neither algorithm), and each fan entry names its certain counterparts (`counterparts`, full element references). It runs `fan_in_out_windowed` 1.1.0 of graph-analysis 0.2.0, which counts a folded edge without complete member data by its observed span instead of leaving it out; the rapid movement run is unchanged. A descriptor pinned at 1.0.0 no longer matches.

## 0.5.3 - 2026-12-06

### Changed

- Depends on `@neburyx-kit/graph-analysis` 0.1.3, pinned exactly: each analysis run's deadline now also covers the runner's preparation of its input, so a tool's run ends within the deadline it was given even when that preparation is slow. `flow_summary` still gives its second run what is left of the tool's deadline, and that run's preparation now counts against it.

## 0.5.2 - 2026-12-06

### Fixed

- `flow_summary` is refused with `cancelled` and returns no finding when the signal aborted before the second run starts and the time left for it is also spent; before, it answered `partial` with `rapid-movement-deadline`.

## 0.5.1 - 2026-12-06

### Fixed

- `rank_and_group` and `flow_summary` return a finished result unchanged when the signal aborts after the runs they need have finished and before the tool returns, as `find_cycles` and `shared_identifiers` already did; before, they answered `refused` with `cancelled` and discarded it. An abort before the runs finish still stops them, and an abort between the two runs of `flow_summary` still stops the second.

## 0.5.0 - 2026-12-04

### Added

- `createStarterAnalysisRunner(options?)` makes the library's `AnalysisRunner` for the four starter analysis tools, with exactly the algorithms they run registered, so a host needs no direct use of `@neburyx-kit/graph-analysis`. The package also re-exports `DEFAULT_LIMITS`, `LIMIT_CEILINGS`, `DEFAULT_MAX_WORKERS` and the types `Limits`, `LimitSettings` and `AnalysisRunner`.

## 0.4.0 - 2026-12-04

### Added

- `createPathToolSpec` takes an optional `relationshipTypes` (the types a source allows). The model may then narrow a search with `relationshipTypes`, a list of those types with none twice; omitted or empty means all of them, and the request always carries the types the read may follow. A value outside the list, a type twice and a list that is not an array are refused before any read. `pathsOperationFor(types)` is the operation to register (the types as an enum, version `1.1.0`), `PATHS_TYPED_VERSION` and `PATHS_INVALID_RELATIONSHIP_TYPES_CODE` are new, and `pathContractCasesFor(types)` in `./testing` holds the contract cases. A list of no type, a type twice or an empty type makes `createPathToolSpec` and `pathsOperationFor` throw. Without the option nothing changes.

## 0.3.1 - 2026-12-04

### Fixed

- A refused call is now reported in its place in the order of the response, between the dispatches of the calls before and after it, and decided after the calls before it have run. Before, a refusal could be reported ahead of an earlier call's dispatch, and a hook that failed on it could stop an earlier call from running.
- A call asked for after the turn was stopped is reported as `turn-stopped` whatever it asked for, an unknown name, a read kept for the answer and arguments that do not fit included.
- Arguments are checked against the offer's schema with `safeParseAsync`, so an offer whose schema holds an asynchronous refinement works as it did in 0.2.0.

## 0.3.0 - 2026-12-04

### Added

- `runAgent` takes an optional `onRefused` hook, called and awaited for every call the loop refuses before it asks the host's dispatch: a name that is not offered, arguments that do not fit, a read asked for after the calls were kept for the answer, a call over the tool-call limit and a call after the turn was stopped. It is given `ToolRefusal` (`callId`, `reason` and `name` only for an offered name, never an argument or an error text); `RefusalReason` names the five reasons. A hook that throws or rejects ends the turn like a dispatch that throws.

### Changed

- A call whose arguments do not fit its tool is now recognised before the framework runs the tool; the model still reads the same fixed sentence, and nothing else about a turn changes for a host that gives no hook.

## 0.2.0 - 2026-12-03

### Changed

- **Breaking for hosts: this release depends on `@neburyx-kit/llm-runtime` 0.2.0, where the audit fails closed.** A turn on an audited chat model now throws `AuditUnavailableError` and returns no answer when the host's sink rejects the event of a model call, where it used to go on. An earlier tool-dispatch failure of the same turn is still the error thrown; the host's sink has already received the lost event. No code of this package changed for it. A host that has a copy of `@neburyx-kit/llm-runtime` 0.1 beside this one should move both together, so that `instanceof AuditUnavailableError` sees one class.

## 0.1.0 - 2026-12-03

### Added

- The entity search tool: `search_entities` finds entities by the value of a searchable property. `searchEntitiesDescriptor`, `SEARCH_ENTITIES_OPERATION`, `createSearchEntitiesSpec` (the host's searchable list, a coverage recorder and the dispatch's page settings), `SearchConfigError`, `MAX_NODES` (25 nodes per call) and `MAX_VALUE_LENGTH` (256), both starting figures, and `searchEntitiesContractCases` in the testing entry.
- Added the `flow_summary` tool (`createFlowSummaryTool`, `flowSummaryDescriptor`, `FLOW_SUMMARY_COVERAGE_KEY`) over the windowed fan algorithm and the rapid movement algorithm of `@neburyx-kit/graph-analysis`: fan-in, fan-out and pass-through nodes of a time window, each with its evidence, the skips of each run, and an honest `partial` or `refused` result when a limit, the shared deadline or a cancellation stops a run; `flowSummaryContractCases` and the behaviour suite `flowSummaryBehaviourFailures` in `./testing`.
- The `rank_and_group` tool (`createRankAndGroupTool`, `rankAndGroupDescriptor`): the most central nodes of the host's subgraph by degree, betweenness or pagerank, each with its community by Louvain, with the edges as citations and exact counts; where a limit or the deadline stops one of the two runs it returns the other with the stop named. `rankAndGroupContractCases` in `./testing`.
- The element retrieval tool: `get_elements` fetches entities and relationships by reference. `GET_ELEMENTS_DESCRIPTOR`, `GET_ELEMENTS_OPERATION` (closed parameters, at most `MAX_REFERENCES` of 25 references, a starting figure), `createGetElementsSpec` with a host recorder for the evidence a result cites, and `getElementsContractCases` in the testing entry.
- Added the framework I/O guard: every `LANGSMITH_*` and `LANGCHAIN_*` variable is deleted from the process environment at load and at each turn unless a host's own switch and the required variables opt in; `runNoTracingEgressTurn` in `./testing`.
- The tool extension mechanism: `createToolSet` (register, replace, wrap and drop tools, host tools beside the starter ones, dispatch IDs apart from names, collisions omitted or aliased), `checkVersionChange`, `catalogueFailures` and the `toolContractFailures` harness in `./testing`.
- The typed read dispatch (`maxPages` defaults to 5 and may not pass 20): `createReadDispatch` (host-fixed operation binding, parameter checks against the operation's closed schema, every read charged to the budget, bounded pages with honestly merged coverage, a read tool built from a spec) and the in-memory `Reader` kit `createMemoryReader` in `./testing`.
- The `expand` read tool (neighbour expansion): `createExpandToolSpec`, `EXPAND_OPERATION` and `EXPAND_TOOL_NAME`, with paging, honest count labels, filters, the reader's facets and a coverage record for an empty result; in `./testing`, `EXPAND_CONTRACT_CASES`, and `expandBehaviourFailures`.
- Added the `find_cycles` tool (`createFindCyclesTool`, `findCyclesDescriptor`) over the cycle finder of `@neburyx-kit/graph-analysis`, and `findCyclesContractCases` in `./testing`; `agent-kit` now depends on `@neburyx-kit/graph-analysis`.
- The `find_paths` read tool (bounded paths between two entities): `createPathToolSpec`, `PATHS_OPERATION` and `PATHS_TOOL_NAME`, with hop and path limits, labelled partial results, valid paths only and a coverage record for an empty result; in `./testing`, `PATH_CONTRACT_CASES` and `pathBehaviourFailures`. A read tool's `toResult` now also receives the model's arguments.
- `screen_list`: a tool of kind `screening` over host-loaded lists, built by `createScreenListTool`, with its descriptor and `SCREEN_LIST_CASES` in `./testing`.
- The tool `shared_identifiers` (`createSharedIdentifiersTool`, `sharedIdentifiersContractCases` in `./testing`): an analysis tool over a `@neburyx-kit/graph-analysis` runner and the host's projection function; the model gives only a basis, every group cites its edges, and a stopped run is partial or refused. `@neburyx-kit/graph-analysis` is a new workspace dependency.
