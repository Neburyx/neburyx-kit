# Neburyx Kit

General-purpose libraries for AI and graph-analysis work: model ports, answer checking, an agent kit,
graph analysis on a bounded subgraph projection, screening and evaluation. They are built so any host
can use them (an investigation product, an MCP server, a standalone tool) and so a fork can extend them.

**Licence:** Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)).

**Status:** the eight packages are released as tagged, checksummed local tarballs, built by the [release checklist](docs/release-checklist.md); each package's `CHANGELOG.md` lists what it holds. Nothing is published to a registry.

## Quickstart

Requires Node 24 and pnpm (the exact version is pinned in `package.json`).

```bash
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs lint, typecheck, the unit suites, the repo-structure check, the vocabulary check and the licence check.
CI runs the same command on every push.

**Licences.** Permissive licences only apply to everything we ship; development tooling may carry listed MPL-2.0
exceptions in `config/licence-exceptions.txt`; one exact Unlicense package version (a public-domain dedication) is listed there too, bound to the one dependency path through the Anthropic SDK that reaches it, and no other Unlicense package is allowed. `pnpm check:licences` checks the resolved dependency tree against
`NOTICE`; `pnpm licences:update` rewrites the third-party section of `NOTICE`. Before a release artifact is packed,
run `pnpm install --frozen-lockfile` and `pnpm check:licences` (exit 0), then `pnpm check:licences --archive <tarball>`
on the exact tarball, after packing and before tagging or vendoring (exit 0; the SHA-256 it prints must equal the one the private archive scan and the release notes record). Read the tarball's member list and the packing inputs too: a renamed copy of plain JavaScript or CSS from an excepted package is not detectable by the check. A package pin is added only with the check.

Checks that need the private hooks of the maintainer's machine run locally only:

```bash
sh scripts/install-hooks.sh <path-to-private-hooks>
pnpm check:hooks
```

**Versions.** Each package has its own version and changelog; see [versioning and changelogs](docs/versioning.md) and the [release checklist](docs/release-checklist.md).

**Extending.** [Extending the libraries](docs/extending.md) shows how to add a tool, a graph algorithm, a statement check, a model adapter, an evaluation set or a screening matcher, and how to run each package's contract suite.

## Layout

| Folder | Holds |
|---|---|
| `packages/` | The libraries, each under the `@neburyx-kit/` scope. `packages/contracts` holds the shared contracts: bindings, semantic checks and ports (see its [README](packages/contracts/README.md)); `packages/llm-runtime` holds the model ports, the audited call, recording and replay, and conformance cases for adapters (see its [README](packages/llm-runtime/README.md)); `packages/grounded-answers` holds the answer check engine (see its [README](packages/grounded-answers/README.md)); `packages/llm-providers` holds the Anthropic, OpenAI-compatible and local-server adapters, with a loopback stub for their tests (see its [README](packages/llm-providers/README.md)); `packages/agent-kit` holds the agent loop, the descriptor registry, the budget counters and the checked answer tool (see its [README](packages/agent-kit/README.md)); `packages/graph-analysis` holds the bounded analysis runner and its contract suite for algorithms (see its [README](packages/graph-analysis/README.md)); `packages/screening` holds the matching of names and identifiers against host-loaded lists, with scores, reasons and each list's provenance and version (see its [README](packages/screening/README.md)) |
| `schemas/` | JSON Schema sources and fixtures for the shared contracts, listed in its [README](schemas/README.md) |
| `examples/` | Runnable examples that use the libraries with no product code |
| `tools/` | Repo tooling: the package-boundary check, the vocabulary check, the licence check and the hook checks |
| `config/` | The domain-word list and its allowlist, the refused package names, the licence exceptions and the NOTICE header baseline |
| `scripts/` | Setup scripts, such as the hook installer |
| `.githooks/` | The commit and push hooks, which delegate to the private hooks |

## Rules the code follows

- The core packages open no connection and read no file of their own; a host passes in everything they use.
- No package imports a `@neburyx/*` product package.
- Fixtures are small, synthetic and generated inside this repo.
