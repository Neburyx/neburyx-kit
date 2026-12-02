# Neburyx Kit

General-purpose libraries for AI and graph-analysis work: model ports, answer checking, an agent kit,
graph analysis on a bounded subgraph projection, screening and evaluation. They are built so any host
can use them (an investigation product, an MCP server, a standalone tool) and so a fork can extend them.

**Licence:** Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)).

**Status:** the repository foundation. No package has been released yet.

## Quickstart

Requires Node 24 and pnpm (the exact version is pinned in `package.json`).

```bash
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs lint, typecheck, the unit suites, the repo-structure check and the vocabulary check.
CI runs the same command on every push.

Checks that need the private hooks of the maintainer's machine run locally only:

```bash
sh scripts/install-hooks.sh <path-to-private-hooks>
pnpm check:hooks
```

## Layout

| Folder | Holds |
|---|---|
| `packages/` | The libraries, each under the `@neburyx-kit/` scope |
| `schemas/` | JSON Schema sources for the shared contracts |
| `examples/` | Runnable examples that use the libraries with no product code |
| `tools/` | Repo tooling: the package-boundary check, the vocabulary check and the hook checks |
| `config/` | The domain-word list and its allowlist |
| `scripts/` | Setup scripts, such as the hook installer |
| `.githooks/` | The commit and push hooks, which delegate to the private hooks |

## Rules the code follows

- The core packages open no connection and read no file of their own; a host passes in everything they use.
- No package imports a `@neburyx/*` product package.
- Fixtures are small, synthetic and generated inside this repo.
