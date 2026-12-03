# Changelog

## Unreleased

- Added the framework I/O guard: every `LANGSMITH_*` and `LANGCHAIN_*` variable is deleted from the process environment at load and at each turn unless a host's own switch and the required variables opt in; `runNoTracingEgressTurn` in `./testing`.
- The tool extension mechanism: `createToolSet` (register, replace, wrap and drop tools, host tools beside the starter ones, dispatch IDs apart from names, collisions omitted or aliased), `checkVersionChange`, `catalogueFailures` and the `toolContractFailures` harness in `./testing`.
- The typed read dispatch (`maxPages` defaults to 5 and may not pass 20): `createReadDispatch` (host-fixed operation binding, parameter checks against the operation's closed schema, every read charged to the budget, bounded pages with honestly merged coverage, a read tool built from a spec) and the in-memory `Reader` kit `createMemoryReader` in `./testing`.
- The `expand` read tool (neighbour expansion): `createExpandToolSpec`, `EXPAND_OPERATION` and `EXPAND_TOOL_NAME`, with paging, honest count labels, filters, the reader's facets and a coverage record for an empty result; in `./testing`, `EXPAND_CONTRACT_CASES`, and `expandBehaviourFailures`.
