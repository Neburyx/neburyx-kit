# Standalone agent example

A small agent that answers questions about a synthetic set of things and their relationships, using only the kit's libraries. It shows one tool-calling turn end to end: a host that owns the tools, checks permission before each dispatch, writes an audit event per call, caps reads and calls with budgets, and accepts an answer only through the checked final tool, so every kept sentence cites what was read.

## Run it

```bash
pnpm install --frozen-lockfile
pnpm --filter @neburyx-kit/example-standalone-agent start
pnpm test
```

The run prints the end state, the cited answer, the evidence lines the citations point at and the audit records.

## What it shows

- **A cited search.** `search_entities` reads from an in-memory source; the host keys each line the model is sent, and the answer's sentences cite those keys.
- **Answer check refusals.** A sentence the engine cannot back, an unknown citation or a name never sent is removed; an answer with nothing kept is refused.
- **Rejections before dispatch.** Unknown tools, bad arguments and tools not offered never reach the source.
- **Permission and audit.** The actor's permission is checked before dispatch; a refusal is audited as denied. Each call writes a valid audit event.
- **Budgets.** Read, model-call and tool-call limits per turn and per run.
- **A replaced and an added tool.** The ordered search replaces the starter search at a raised version under the tool-set rules, and `list_relationships` is added as a host tool, both held to the contract cases.

## The model is a scripted stub

The turn is driven by the kit's scripted stub model, which plays a fixed script and never reads the question. Recording and replay in `llm-runtime` cover the `TextModel` port only, so they cannot drive a tool-calling turn. No test and no run makes a live model call; no key is read or needed.

## Boundaries

- Synthetic data only; nothing is read from a file or the environment.
- Only `src/main.ts` writes to standard output.
- The example is private: it is not packed or published, and `pnpm check:structure` (which walks `packages/`) does not cover it. `src/boundary.test.ts` is its own check: no product import, file, network or process module, environment read or provider package in its sources, manifest or lockfile importer.
- It has no changelog.
