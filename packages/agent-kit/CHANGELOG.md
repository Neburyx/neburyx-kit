# Changelog

## Unreleased

- Added the framework I/O guard: every `LANGSMITH_*` and `LANGCHAIN_*` variable is deleted from the process environment at load and at each turn unless a host's own switch and the required variables opt in; `runNoTracingEgressTurn` in `./testing`.
- The tool extension mechanism: `createToolSet` (register, replace, wrap and drop tools, host tools beside the starter ones, dispatch IDs apart from names, collisions omitted or aliased), `checkVersionChange`, `catalogueFailures` and the `toolContractFailures` harness in `./testing`.
