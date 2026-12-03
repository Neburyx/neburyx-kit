# CLAUDE.md — neburyx-kit

Guidance for any Claude Code session in this repository.

## What this repo is

General-purpose AI and graph-analysis libraries under the `@neburyx-kit/` scope, Apache-2.0. Hosts use
them through ports; a fork can extend them. The product repo `neburyx` is a read-only reference and is
never edited from here.

## Rules

- **Core packages open no connection and read no file of their own.** Network clients live only in
  `llm-providers`, which takes its destination and a resolved credential from the host and reads no
  environment variable or file. The package-boundary check enforces this.
- **No product imports.** No package imports or depends on a `@neburyx/*` package or reaches into the
  product tree.
- **Public-safe content only.** No private IDs or planning names, no organization, vendor or schema
  names from anyone's field experience, no domain-pack words in code, prompts, copy or docs (the
  vocabulary check enforces the word list in `config/`).
- **Synthetic data only.** Fixtures are small and generated independently inside this repo. Never copy
  benchmark data, exports or recordings from elsewhere.
- **Dependencies** are pinned exactly. Permissive licences only apply to everything we ship; development tooling may carry
  listed MPL-2.0 exceptions in `config/licence-exceptions.txt` (exact package and version, a reason and an approval date;
  never vendored, modified or packed). The one exact Unlicense version listed there (a transitive of the Anthropic SDK), bound to its one listed dependency path (a new path is refused), may ship; no other Unlicense package is allowed. A package pin is added only with the check: `pnpm check:licences` must pass, and
  `NOTICE` is kept in step with `pnpm licences:update`.

- **The model runtime** (`packages/llm-runtime`) holds the `TextModel` and `ToolChatModel` ports, the audited call that writes one neutral event per model call, recording and replay, and the conformance cases an adapter must pass, shipped through its `./testing` entry. It takes the sink, the clock and the event IDs from the host.
- **The provider adapters are `packages/llm-providers`.** The Anthropic, OpenAI-compatible and local-server adapters take their destination and a resolved credential from the host, read no environment variable and no file, send to that destination only and follow no redirect. Tests use its loopback stub and make no live call.
- **The agent kit** (`packages/agent-kit`) runs one tool-calling turn on deepagents in which the host dispatches every tool, owns the budgets and gets an answer only through one checked final tool. Its framework guard (`src/framework-guard.ts`, loaded first by the package and by `./testing`, and run at the start of each turn) deletes every `LANGSMITH_` and `LANGCHAIN_` variable from the real environment unless the host's own opt-in switch (a name the host supplies) and the required variables are set; no other file names them, and tests and an architecture check keep it in force. Its `./testing` entry holds the allowlist helper, the no-egress turn and the version record helpers.
- **List screening is `packages/screening`.** It normalizes names and identifiers and matches them exactly and fuzzily against lists the host loaded, with a score, the reasons and the list's provenance and version on every match; its core opens no connection, reads no file and calls no model, and the agent kit's `screen_list` tool runs on it. The host decides what a model sees of a screening result.
- **The contracts are the shared language.** `packages/contracts` defines the shapes the other packages exchange: JSON Schema in `schemas/` is the source,
  the Zod bindings are held equal to it by a test, and the rules a schema cannot state are semantic functions. A new shape needs its schema,
  binding, fixtures (`valid`, `invalid`, `semantic-invalid`) and an entry in the package README.
- **The answer check engine is `packages/grounded-answers`.** It removes every sentence of an answer that does not hold against the text it was written from; its core opens no connection and reads no file.
  Every export has a line in its README, and a test keeps the two in step. It also holds the check runner and its worker script (`check-runner.ts`, `check-worker.ts`), which run a check in a bounded, terminable worker thread.
- **Two files are exempt from the string-literal rule of the boundary check.** The check refuses a module reference that is not a string literal; `tools/package-boundary` exempts exactly `packages/grounded-answers/src/check-worker.ts` and `packages/graph-analysis/src/analysis-worker.ts`, each for its one computed dynamic `import()` of the module the host names. Every other rule still applies to them, and no other file joins that list without a decision.
- **One file may read and delete the process environment by a computed name.** `tools/package-boundary` exempts exactly `packages/agent-kit/src/framework-guard.ts` from the rule against a computed `process.env` key, because the guard deletes the tracing variables by name (and its test functions set and restore only names that match the rule); a credential-name read in that file is still refused, and so is every other check. No other file joins that list without a decision.

- **A test file that may run a process or the TypeScript compiler sets its own generous timeout.** It calls `vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })` at the top (at least 30 s each); `test/process-timeouts.test.ts` finds those files by what they import (a process or worker module, a TypeScript program, or a helper that uses one) and fails when one has no such line or when any other test file sets a timeout. The default of 5 s stays everywhere else.
- **The bounded analysis runner is `packages/graph-analysis`.** It runs a registered graph algorithm on a projection within explicit limits, a deadline and cancellation, and returns the one analysis result of `contracts`. A synchronous algorithm runs in a worker thread it can terminate (`analysis-worker.ts`); a cooperative one yields between batches.

- **The extension guide is `docs/extending.md`.** `test/extension-guide.test.ts` checks it: every name a `ts` block imports from an entry is exported there, and all `ts` blocks compile together (a fragment is fenced as `text`). `test/export-documentation.test.ts` requires every package to keep a `src/documentation.test.ts` that reads its README and every entry its manifest lists, and the nine starter tool names in the `agent-kit` README. A change to a public name updates the guide in the same change.

## Git

- If a GitHub remote is created by the founder, it is private until the founder decides otherwise.
- Commit only when asked. Do not push unless asked.
- The founder authors every commit with the repo's configured `user.name` and `user.email`. Never pass
  `--author`, never change the global git config, and add no co-author or AI attribution to a commit
  message or pull request text.
- Never force-push or rewrite pushed history without asking.

## Commands

| Command | Does |
|---|---|
| `pnpm check` | Lint, typecheck, unit suites, repo-structure check, vocabulary check, licence check (CI runs this) |
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | The parts of `check` |
| `pnpm check:structure` | Every package has a boundary test that calls the check |
| `pnpm check:vocabulary` | Domain-pack words in tracked files; `--staged` and `--message <file>` are used by the hooks |
| `pnpm check:licences` | Every package in the resolved tree is allowed and in `NOTICE`; the licence file, exceptions and pins agree (runs in `pnpm check`) |
| `pnpm licences:update [--record name@version=LICENCE ...]` | Rewrites the third-party section of `NOTICE` from the tree; `--record` gives the licence of a package pnpm skipped on this platform |
| `pnpm check:licences --archive <tarball>` | Before a release artifact is packed and tagged: run `pnpm install --frozen-lockfile` and `pnpm check:licences` (exit 0), then this on the exact tarball, after packing and before tagging or vendoring (exit 0; it prints the SHA-256 it inspected, which must equal the one the private archive scan and the release notes record). Also read the tarball's member list and the packing inputs: a renamed copy of plain JavaScript or CSS from an excepted package is not detectable by the check |
| `pnpm pack:package <package folder> --out <folder> [--schemas <folder>]` | Builds a package to JavaScript and declarations in a scratch folder, copies in the tracked schemas and fixtures and the documents, packs it and prints the tarball path and its SHA-256. The checkout is not changed |
| `pnpm check:install --artifact <name>@<version>=<sha256>=<tarball> ... [--kit-lockfile <file>] [--with-optional-peers] [--probe <file>]` | Installs the given tarballs into an empty workspace, compares the third-party graph with the lockfile and runs a probe from the installed files; the probe of each package is `tools/release/probes/<folder>.mjs` |
| `pnpm check:hooks` | Local only: the hooks refuse private wording in a disposable repo |
| `sh scripts/install-hooks.sh <path>` | Installs the hooks, with the private hooks folder given by local path |

## Working here

Match the style of the files around you: strict TypeScript, no `any`, no non-null assertions, named
exports, tests with the code. Say plainly what was run and what was not.
