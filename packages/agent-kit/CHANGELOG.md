# Changelog

## Unreleased

- Added the framework I/O guard: every `LANGSMITH_*` and `LANGCHAIN_*` variable is deleted from the process environment at load and at each turn unless a host's own switch and the required variables opt in; `runNoTracingEgressTurn` in `./testing`.
