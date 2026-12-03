# MCP server example

A small Model Context Protocol server over the kit's libraries, in a host that is not Neburyx. It serves one registered read tool over an in-memory `Reader` and four analysis tools over a projection held in memory, on standard input and output. Nothing here connects to a real source, opens a network port or calls a model.

## Start it

```bash
pnpm install --frozen-lockfile
pnpm test
node examples/mcp-server/src/main.ts
```

The server reads one JSON-RPC message per line from standard input and writes one reply per line to standard output; it ends, after writing every pending reply, when input ends. A client configuration launches it with `node`, for example:

```json
{ "command": "node", "args": ["<path to this repository>/examples/mcp-server/src/main.ts"] }
```

Do not launch it through `pnpm`: pnpm prints a banner line on standard output, which is not a protocol line. (`pnpm --silent --filter @neburyx-kit/example-mcp-server start` is silent and is what the tests use.)

## What it offers

| Tool | What it is |
|---|---|
| `search_entities` | The registered read: entities whose property holds a value exactly, through `createReadDispatch` over a registered operation and the in-memory reader of the agent kit's testing entry |
| `shared_identifiers` | Actors that share an identifier node or an identifier value |
| `find_cycles` | Bounded cycles over the projection |
| `flow_summary` | Fan-in, fan-out and rapid movement of dated value links in a window |
| `rank_and_group` | The most central nodes with the community each is in |

The listed input schema of each tool is the closed schema of its descriptor, unchanged; the version is in the tool's `_meta.version`. A tool takes typed values only: an extra field (a query, a projection, a limit) is refused as `invalid-arguments` before anything runs.

## Results pass through unchanged

A `tools/call` answers `{ content: [{ type: "text", text }], structuredContent, isError }`. `structuredContent` is the contract tool result exactly as the tool returned it, with its status, output, citations, input coverage and omitted entries, and every count keeps its label (exact, estimated, lower bound or unknown); `text` is the same JSON. `isError` is true for a `failed` or a `refused` result and false for `ok` and `partial`. Nothing is summarized, rounded or dropped, so a client that reads a result sees whether it is complete.

## The protocol it speaks, and why it has no SDK

It speaks the lifecycle (`initialize`, the `initialized` notification, `ping`) and two methods (`tools/list`, `tools/call`) of protocol versions `2025-11-25` and `2025-06-18`, as newline-delimited JSON-RPC 2.0 on standard input and output. The list is not paged (a `cursor` is refused), no `outputSchema` is listed (`structuredContent` is the whole result envelope, not the tool's `output`), batches are refused, and there are no resources, prompts, sampling or notifications. A line over 1,048,576 characters (UTF-16 code units) is dropped and answered with an invalid-request error. Every error reply is `{ code, message }` with a fixed message for its code and never holds a thrown error's text; a tool or reader that throws gives the internal error `-32603`.

It does not use the official SDK on purpose. A trial install added 87 packages to the dependency tree (a web framework, an HTTP server and more that a standard-input server never uses) and, because `langsmith` declares the SDK as an optional peer, re-resolved the pinned `langchain` packages that the agent kit ships on. A host that needs more of the protocol than this subset should use the SDK in its own tree.

## Boundaries

- Synthetic data only; the source and the projection are built in memory (`src/fixture.ts`, with the known answers stated beside them). No file or environment variable is read, no model is called, no key is used and the server never writes standard error.
- It depends only on workspace packages (`agent-kit`, `contracts`, `graph-analysis`).
- The example is private: it is not packed or published, and `pnpm check:structure` (which walks `packages/`) does not cover it. `src/boundary.test.ts` is its own check: no product import, network, file system or child-process module, environment read, provider package or protocol SDK in its sources, manifest or lockfile importer, and standard output written in `src/main.ts` only.
- It has no changelog.
