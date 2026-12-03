# Extending the libraries

This guide is for a team that forks the repository, or depends on its packages, and wants to add to them: a tool, a graph algorithm, a check on answers, a model adapter, an evaluation set or a screening matcher. For each one it shows what you add, the names you build on, the suite that proves your addition keeps the contract, and the limits the rules below put on it. Versions and changelogs follow [versioning and changelogs](versioning.md).

Every code block in this guide is checked by a test (`test/extension-guide.test.ts`): each name it imports is exported by the entry it imports from, and all the blocks compile together. A block that only shows a shape and is not a whole module is marked `text`.

## The eight packages

| Package | What it holds |
|---|---|
| [`contracts`](../packages/contracts/README.md) | The shapes the other packages exchange: schemas, bindings, semantic rules, ports |
| [`llm-runtime`](../packages/llm-runtime/README.md) | The model ports, the audited call, recording and replay, the conformance cases for an adapter |
| [`llm-providers`](../packages/llm-providers/README.md) | Ready model adapters and a loopback stub for tests |
| [`grounded-answers`](../packages/grounded-answers/README.md) | The engine that removes every sentence of an answer that does not hold against the text it came from |
| [`agent-kit`](../packages/agent-kit/README.md) | The agent loop, the tool set, the typed read dispatch and the nine starter tools |
| [`graph-analysis`](../packages/graph-analysis/README.md) | Graph algorithms run on a projection within limits, a deadline and cancellation |
| [`evals`](../packages/evals/README.md) | The test-set format, scorers and the comparison of two runs |
| [`screening`](../packages/screening/README.md) | Matching of names and identifiers against lists the host loaded |

## The seven extension points

| You add | Package | The suite that proves it | Section |
|---|---|---|---|
| A tool | `agent-kit` | `toolContractFailures` | [Add a tool](#add-a-tool) |
| A starter tool replaced, wrapped or dropped | `agent-kit` | `toolContractFailures` with the cases of the tool it stands for | [Change a starter tool](#change-a-starter-tool) |
| A graph algorithm | `graph-analysis` | `runAlgorithmContract` | [Add a graph algorithm](#add-a-graph-algorithm) |
| A statement check | `grounded-answers` | `runStatementCheckCases` and `runStatementCheckContract` | [Add a statement check](#add-a-statement-check) |
| A model adapter | `llm-runtime`, `llm-providers` | `CONFORMANCE_CASES` | [Add a model adapter](#add-a-model-adapter) |
| An evaluation set | `evals` | `runEvalContractSuite` | [Add an evaluation set](#add-an-evaluation-set) |
| A screening matcher | `screening` | `matcherContractFailures` | [Add a screening matcher](#add-a-screening-matcher) |

A new shared shape is a smaller case of the same: follow "Adding a shape" in the [`contracts` README](../packages/contracts/README.md) and prove it with `runContractSuite` from `@neburyx-kit/contracts/testing`.

## The rules every extension keeps

These hold for every addition. The suites check them where a suite can; the rest are yours to keep.

- **Values travel only as parameters.** A tool, an operation or an algorithm takes typed values. No query text, no command and no code is ever part of an input, and a model never writes one. A tool's input is a closed object (`additionalProperties: false`), so a field the schema does not name is refused before anything runs.
- **Every read is bounded.** A read request has a page size and a deadline; the read dispatch of `agent-kit` follows at most `maxPages` pages (20 at the most) and spends from the host's budget before each request; an analysis has step, path-length and cycle limits and a deadline. A host may lower a limit and never raise it past its ceiling. Never fetch a whole neighbourhood: page it, and say what was not read.
- **Every count carries a label.** A count is `exact`, `estimated`, `lowerBound` or `unknown`, with the scope it was counted in. A count of work a limit stopped is `lowerBound` or `unknown`, never `exact`. Never invent a number.
- **Every answer is cited.** A result that carries output names what it rests on, and an answer sentence is kept only when what it cites holds. A check on answers can only remove a sentence; it never adds one.
- **A masked or unavailable value is never an oracle.** It is never grouped, joined, compared or matched on, and no result, count or message may reveal it, not even by the difference between two answers.
- **The core packages open no connection, read no file and call no model.** The host loads data, holds the credentials and decides what a model sees. The one place a host-chosen destination is used is a model adapter, and it takes the destination and the credential from the host.

## Running the contract suite of each package

Each package keeps its tests next to its source. In this repository, run one package's tests with `pnpm vitest run packages/<folder>` (for example `pnpm vitest run packages/graph-analysis`), and everything with `pnpm check`. In a fork that depends on the packages, run the suite from your own tests, importing it from the `./testing` entry of the package (or, for `grounded-answers`, from its main entry).

| Package | The suite | The export that runs it | Command for that package's tests |
|---|---|---|---|
| `contracts` | The schemas, bindings and fixtures agree | `runContractSuite` (`@neburyx-kit/contracts/testing`) | `pnpm vitest run packages/contracts` |
| `llm-runtime` | The conformance cases of a model adapter | `CONFORMANCE_CASES` with a `ConformanceRig` (`@neburyx-kit/llm-runtime/testing`) | `pnpm vitest run packages/llm-runtime` |
| `llm-providers` | Each shipped adapter runs those cases over a loopback stub | `startLocalStub` (`@neburyx-kit/llm-providers/testing`) | `pnpm vitest run packages/llm-providers` |
| `grounded-answers` | The cases a statement check must meet | `runStatementCheckContract` and `runStatementCheckCases` (`@neburyx-kit/grounded-answers`) | `pnpm vitest run packages/grounded-answers` |
| `agent-kit` | The contract of a tool, starter or your own | `toolContractFailures` (`@neburyx-kit/agent-kit/testing`) | `pnpm vitest run packages/agent-kit` |
| `graph-analysis` | The assertions that hold for every algorithm | `runAlgorithmContract` (`@neburyx-kit/graph-analysis/testing`) | `pnpm vitest run packages/graph-analysis` |
| `evals` | The test-set schemas, bindings and fixtures agree | `runEvalContractSuite` (`@neburyx-kit/evals/testing`) | `pnpm vitest run packages/evals` |
| `screening` | The contract of a matcher | `matcherContractFailures` (`@neburyx-kit/screening/testing`) | `pnpm vitest run packages/screening` |

Failures name a case, a code or an index; a suite never prints a value from your data.

## Add a tool

A tool is a `ToolImplementation`: a descriptor (name, version, kind, cost class and a JSON Schema for its input and for its output), the description the model reads, a strict Zod schema of the arguments and `run`, which returns a result of the contracts (`ok`, `partial`, `refused` or `failed`). The descriptor and the Zod schema must describe the same closed object. A tool with kind `read` or `analysis` that returns output must cite what it rests on.

The example is a synthetic tool that counts the items of one category in a store the host owns. It takes the category as a typed value, labels its count, and cites a read that the host's recorder returned a key for: a citation must name a record the host holds, so the tool never makes up a key.

```ts
import { z } from 'zod';
import { createToolSet, type ToolImplementation } from '@neburyx-kit/agent-kit';
import { toolContractFailures, type ContractCases } from '@neburyx-kit/agent-kit/testing';

const descriptor = {
  name: 'count_items',
  version: '1.0.0',
  kind: 'read',
  costClass: 'low',
  inputSchema: { type: 'object', properties: { category: { type: 'string' } }, required: ['category'], additionalProperties: false },
  outputSchema: {
    type: 'object',
    properties: {
      total: {
        type: 'object',
        properties: { quality: { type: 'string', enum: ['exact', 'estimated', 'lowerBound', 'unknown'] }, value: { type: 'integer', minimum: 0 }, scope: { type: 'string' } },
        required: ['quality', 'scope'],
        additionalProperties: false,
      },
    },
    required: ['total'],
    additionalProperties: false,
  },
} as const;

/** `record` stores what was read (the host's own record) and returns the key a citation names. */
export function createCountItemsTool(store: ReadonlyMap<string, number>, record: (category: string, found: number | undefined) => string): ToolImplementation {
  return {
    descriptor,
    description: 'Counts the items of one category.',
    schema: z.strictObject({ category: z.string() }),
    run: (args) => {
      const category = String(args['category']);
      const found = store.get(category);
      const key = record(category, found);
      return Promise.resolve(
        found === undefined
          ? { status: 'ok', output: { total: { quality: 'unknown', scope: 'source-total' } }, citations: [{ kind: 'read', key }] }
          : { status: 'ok', output: { total: { quality: 'exact', value: found, scope: 'source-total' } }, citations: [{ kind: 'read', key }] },
      );
    },
  };
}

export const COUNT_ITEMS_CASES: ContractCases = {
  descriptor,
  valid: [{ category: 'a' }],
  invalid: [{}, { category: 3 }, { category: 'a', query: 'anything' }],
};

export async function registerAndProve(): Promise<void> {
  const tool = createCountItemsTool(new Map([['a', 3]]), (category) => `read-${category}`);
  const set = createToolSet();
  const added = set.addHost(tool);
  if (!added.ok) throw new Error('the tool was refused');
  const failures = await toolContractFailures(tool, COUNT_ITEMS_CASES);
  if (failures.length > 0) throw new Error(`the tool fails its contract: ${failures.map((failure) => failure.code).join(', ')}`);
}
```

`addHost` registers the tool and refuses it when the descriptor fails the contract, when the input schema is not a closed object or when the Zod schema does not name the same properties. `set.offers()` gives what the model is offered and `set.dispatch` runs a request. The model asks for the name, never for a dispatch ID.

`toolContractFailures(tool, { descriptor, valid, invalid })` runs the tool through the cases its owner fixed and lists each failure by code: `descriptor-changed`, `valid-input-refused`, `invalid-input-reached-run`, `schema-disagreement`, `result-invalid`, and (before any case runs) `contract-invalid` for cases whose descriptor is not a contract descriptor and `registration-refused` for a tool the set refuses. The cases above include an input with a field the schema does not hold (`query`): it must be refused before `run`.

Limits: the tool takes typed values only, never query text. A read it makes is bounded by the host's reader and budget (the read dispatch of `agent-kit` spends one unit of its `READS` budget before each request and follows at most `maxPages` pages, 20 at the most), and a result carries count labels that say what they cover.

## Change a starter tool

`agent-kit` ships nine starter tools. They are offered only when the host registers them, and the host does the work each needs: an operation its reader serves, or a runner and a projection function, or a list.

| Tool | Made by | Kind | The host supplies |
|---|---|---|---|
| `expand` | `createExpandToolSpec`, then `dispatch.tool(spec)` | read | The `EXPAND_OPERATION` served by its `Reader`, and `recordCoverage` |
| `get_elements` | `createGetElementsSpec`, then `dispatch.tool(spec)` | read | The `GET_ELEMENTS_OPERATION` served by its `Reader`, and a recorder for the evidence a result cites |
| `find_paths` | `createPathToolSpec`, then `dispatch.tool(spec)` | read | The `PATHS_OPERATION` served by its `Reader`, and `recordCoverage` |
| `search_entities` | `createSearchEntitiesSpec`, then `dispatch.tool(spec)` | read | The `SEARCH_ENTITIES_OPERATION` served by its `Reader`, the list of searchable properties and a coverage recorder |
| `find_cycles` | `createFindCyclesTool` | analysis | An analysis runner and a function that returns the projection |
| `screen_list` | `createScreenListTool` | screening | The lists the host loaded, and optionally matchers |
| `shared_identifiers` | `createSharedIdentifiersTool` | analysis | An analysis runner, a projection function and the roles of the actor and the identifier |
| `flow_summary` | `createFlowSummaryTool` | analysis | An analysis runner and a projection function |
| `rank_and_group` | `createRankAndGroupTool` | analysis | An analysis runner and a projection function |

External lookups and the checked answer tool are not in the set. The final answer goes through `createCheckedAnswer`, whose `check` is the host's, and a catalogue of the tools a model is offered must hold no lookup tool and no `answer` tool (`catalogueFailures` lists what it must not hold, and what is missing or extra against the names you expect).

A starter tool can be taken as shipped, replaced, wrapped or dropped. The tool set's methods return `{ ok: true }` or `{ ok: false, issues }` and change nothing when they refuse.

```ts
import { createToolSet, type ToolImplementation, type ToolWrapper } from '@neburyx-kit/agent-kit';

export function treatStarterTool(starter: ToolImplementation, replacement: ToolImplementation, limitCalls: ToolWrapper): string[] {
  const set = createToolSet();
  const problems: string[] = [];
  const note = (step: string, result: ReturnType<typeof set.drop>): void => {
    if (!result.ok) problems.push(`${step}: ${result.issues.map((issue) => issue.code).join(', ')}`);
  };
  note('as shipped', set.addStarter(starter));
  note('replaced', set.replace('count_items', replacement));
  note('wrapped', set.wrap('count_items', limitCalls));
  note('dropped', set.drop('count_items'));
  note('dropped again', set.drop('count_items'));
  return problems;
}
```

- **As shipped:** `addStarter(tool)` registers it. When a host tool or a reserved name already has that name, the starter tool is left out (or offered as `<name>_starter` with `onCollision: 'alias'`); a request for the shared name never reaches the starter tool. `addStarter` refuses, and changes nothing, with `duplicate-name` for a second starter tool of the same name, `open-input` for an input that is not a closed object, `input-mismatch` for a Zod schema that does not name the descriptor's properties, and the contract's own issue codes for a descriptor that fails the contract.
- **Replaced:** `replace(name, tool)` swaps the implementation. The replacement must keep the name, the kind and both schemas, and must not lower the version, or it is refused (`schema-changed`, or a code of `checkVersionChange`). Run the replacement through the contract cases of the tool it replaces, for example `toolContractFailures(replacement, EXPAND_CONTRACT_CASES)`. The behaviour suites (`expandBehaviourFailures`, `pathBehaviourFailures`, `flowSummaryBehaviourFailures`) check what a schema cannot state.
- **Wrapped:** `wrap(name, wrapper)` puts a wrapper in front of the tool. It receives the arguments, the control and the inner run, and may refuse, limit or log. A later wrapper runs outside an earlier one, and wrappers stay when the tool is replaced.
- **Dropped:** `drop(name)` removes the tool. `replace`, `wrap` and `drop` act on starter tools only and never touch a host tool: a name for which no starter tool is held (a host tool's name included) is refused with the code `not-held`, and nothing changes.

Limits: a replacement takes the same closed input as the tool it stands for, and a wrapper may only make a call stricter. It never widens an input, never adds a field to it and never turns a refusal into a result.

## Add a graph algorithm

An algorithm is registered with a name, a version and a settings schema, and run by a runner that checks the projection, enforces the limits and builds the result. A cooperative algorithm calls `context.checkpoint()` between bounded batches of work and `context.step()` for each unit; the runner can then stop it from the same thread. The example finds the nodes with at least `minDegree` edges and cites those edges.

```ts
// file: hub-nodes.ts
import type { Finding, JsonObject, Projection } from '@neburyx-kit/contracts';
import { createAlgorithmRegistry, createAnalysisRunner, type CooperativeAlgorithm, type PreparedEdge } from '@neburyx-kit/graph-analysis';
import { runAlgorithmContract } from '@neburyx-kit/graph-analysis/testing';

export const hubNodes: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'hub_nodes',
  version: '1.0.0',
  settingsSchema: { type: 'object', properties: { minDegree: { type: 'integer', minimum: 1 } }, additionalProperties: false },
  run: async ({ nodes, edges }, settings: JsonObject, context) => {
    const minimum = typeof settings['minDegree'] === 'number' ? settings['minDegree'] : 1;
    // One pass over the edges: each unit of work is counted, and the run can be stopped between batches.
    const own = new Map<string, PreparedEdge[]>();
    for (const edge of edges) {
      await context.checkpoint();
      if (!context.step()) return { findings: [], notDone: [{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }], usable: false };
      for (const end of new Set([edge.from.stableId, edge.to.stableId])) {
        const list = own.get(end);
        if (list === undefined) own.set(end, [edge]);
        else list.push(edge);
      }
    }
    const findings: Finding[] = [];
    for (const [index, node] of nodes.entries()) {
      await context.checkpoint();
      if (!context.step()) {
        return { findings, notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: nodes.length - index, scope: 'input' } }] };
      }
      const cited = own.get(node.ref.stableId) ?? [];
      if (cited.length >= minimum && cited.length > 0) {
        findings.push({
          payload: { node: node.ref.stableId, degree: cited.length },
          evidence: cited.map((edge) => edge.ref),
          counts: [{ name: 'degree', count: { quality: 'exact', value: cited.length, scope: 'input' } }],
        });
      }
    }
    return { findings };
  },
};

export async function runHubNodes(projection: Projection, signal: AbortSignal) {
  const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([hubNodes]) });
  return runner.run({ algorithm: 'hub_nodes', version: '1.0.0', settings: { minDegree: 2 }, projection, signal });
}

export function proveHubNodes(): Promise<void> {
  return runAlgorithmContract({ algorithm: hubNodes, settings: { minDegree: 1 } });
}
```

The algorithm above is saved as `hub-nodes.ts`. Put the proof in a test file of your own, `hub-nodes.test.ts`. The testing entry also builds small valid projections: `buildProjection({ nodes, edges })` (coverage and incomplete links are optional), `node(id)` and `storedEdge(id, from, to)`.

```ts
// file: hub-nodes.test.ts
import { createAlgorithmRegistry, createAnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, node, runAlgorithmContract, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { describe, expect, it } from 'vitest';
import { hubNodes } from './hub-nodes.ts';

describe('hub_nodes', () => {
  it('keeps the contract', () => runAlgorithmContract({ algorithm: hubNodes, settings: { minDegree: 1 } }));

  it('reports the nodes with enough edges, citing their edges', async () => {
    const projection = buildProjection({ nodes: [node('a'), node('b'), node('c'), node('d')], edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'a', 'c')] });
    const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([hubNodes]) });
    const result = await runner.run({ algorithm: 'hub_nodes', version: '1.0.0', settings: { minDegree: 2 }, projection });
    expect(result.completion.status).toBe('complete');
    expect(result.findings).toHaveLength(1);
  });
});
```

Run one test file with `pnpm vitest run <path to the file>`, or the whole package with `pnpm vitest run packages/graph-analysis`. A request needs no `signal`; pass one to make the run cancellable. Remember that a finding must cite at least one reference: an algorithm cannot report a node that has no edge, because it would have nothing to cite.

What the algorithm returns is `{ findings, notDone?, usable? }`. The runner builds the rest of the result: the input coverage, the settings echo, the skipped ledger and the completion. A finding's `evidence` is a non-empty list of references that the input holds; a finding that cites one the input lacks, or none, is the fault `finding-evidence`, and the runner does not repair it. An algorithm reads a value or a time only through `context.read`, which is how a masked or unavailable value is counted once as skipped and never grouped.

If an algorithm cannot be stopped from inside (a long synchronous loop), register it as `{ kind: 'synchronous', module: { url, exportName } }` with a module that exports a function made with `defineSynchronous`. The runner runs it in a worker thread and terminates the thread when the deadline passes or the signal aborts. A cooperative algorithm is the better choice whenever it can call `checkpoint` between batches.

**The six limits** are `maxElements`, `maxEdges`, `maxPathLength`, `maxCycles`, `maxSteps` and `deadlineMs`, each with a default and a ceiling. The runner enforces `maxElements`, `maxEdges` and the deadline: it refuses the run before or while the algorithm runs. The algorithm enforces the other three through its context: `context.step()` returns false past `maxSteps`, `context.cycle()` past `maxCycles`, and a search stops at `context.limits.maxPathLength`; the algorithm then reports `limit-steps`, `limit-cycles` or `limit-path-length` in `notDone`. A count of work a limit stopped is `lowerBound` or `unknown`, never `exact`: the runner makes an `exact` one the fault `stop-count-exact`. A request that asks for a limit above its ceiling is refused, never clamped.

**The proof.** `runAlgorithmContract(subject)` takes a `ContractSubject` (`algorithm`, valid `settings` and optional declarations: `valueKey` for the key of node values it reads, `readsTime`, `needsMemberData`, `usesPathLength`, `usesCycles`). It checks a valid result, links with missing legs skipped, the same result twice, masked and unavailable values never grouped, a missing time, folded edges with and without members, the element, edge, step, path and cycle limits, refusals holding no findings, and cancellation and a deadline reached after the algorithm started. It throws a `ContractFailure` that names the case. Declare what your algorithm does: a limit it declares and does not enforce fails.

## Add a statement check

The engine of `grounded-answers` judges each sentence of an answer against the text it was written from and removes the ones that do not hold, with a reason. A statement check is your own addition to its checks: a `StatementCheck` with a `name`, one of the ten reasons and `refuses`, a pure function of the sentence and the checked text. It runs only for a sentence the built-in checks kept, and it can only remove: it never adds a sentence and never makes a removed one stay.

```ts
import { judgeSentences, runStatementCheckCases, runStatementCheckContract, type CheckedText, type Sentence, type StatementCheck, type StatementCheckCase } from '@neburyx-kit/grounded-answers';

export const noExclamation: StatementCheck = {
  name: 'no-exclamation',
  reason: 'citation',
  refuses: (sentence) => sentence.text.trimEnd().endsWith('!'),
};

const checked: CheckedText = {
  text: 'n1: Basket A (id a1)',
  keys: new Map([['n1', 'entity']]),
  lines: new Map([['n1', 'Basket A (id a1)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};

export const NO_EXCLAMATION_CASES: readonly StatementCheckCase[] = [
  { name: 'keeps a plain sentence', sentence: { text: 'Basket A is listed.', cites: ['n1'] }, checked, expected: { verdict: 'kept' } },
  { name: 'removes an excited one', sentence: { text: 'Basket A is listed!', cites: ['n1'] }, checked, expected: { verdict: 'removed', reason: 'citation' } },
];

export function proveNoExclamation(): number {
  return runStatementCheckCases(noExclamation, NO_EXCLAMATION_CASES) + runStatementCheckContract(noExclamation);
}

export function judgeWithIt(sentences: readonly Sentence[]) {
  return judgeSentences(sentences, checked, { statementChecks: [noExclamation] });
}
```

A check with an empty or repeated name, or a reason outside the ten, is refused before anything is judged. A check that throws makes the judgement throw a `StatementCheckError` that names it. `runStatementCheckCases(check, cases)` runs your own cases and throws a `StatementCheckCaseError` naming the first case that is not met. `runStatementCheckContract(check)` runs the cases the package ships against any check: they show that your check runs once for each sentence the built-in checks kept and for no other, that a sentence it refuses is removed once with its reason, that a sentence it accepts comes out as it would without your check, that the counters (`keysRemoved`, `verdictFound`) change only for the reasons `key` and `verdict`, and that a check that refuses nothing leaves the result unchanged.

Limits: a check is trusted code of the host and is pure (no clock, no read, no model). It sees only the sentence and the text that was sent, so it can never reveal a masked value, and it can only remove. A check that must do heavy work is run off the main thread by the host: it writes a module for `createCheckRunner` (a `HeavyCheck`: a module and an export name) whose function calls `judgeSentences` with its statement checks. The first run of such a check is always in place and unbounded; the runner moves it to a bounded, terminable worker thread only after a run measures over its threshold (see the `grounded-answers` README).

## Add a model adapter

A model adapter is a `TextModel`: one method, `complete(request, signal)`, from a prompt to one of three answers, `ok`, `refused` or `failed`, with a token usage that is known or unknown, never zeros. The prompt record (the id, the version and the SHA-256 of the fixed instructions) must come back unchanged. A failure carries one of seven codes (`timeout`, `unreachable`, `rejected`, `rate-limited`, `provider-error`, `bad-reply`, `truncated`).

The adapter takes its destination and its credential from the host. It reads no environment variable and no file, sends to the origin of the URL it was given and no other, and follows no redirect. The example sends one JSON request and reads the reply strictly.

```ts
import { promptRecordOf, type ModelAnswer, type ModelRequest, type TextModel } from '@neburyx-kit/llm-runtime';
import { CONFORMANCE_CASES, type ConformanceScenario } from '@neburyx-kit/llm-runtime/testing';
import { json, startLocalStub, type StubReply } from '@neburyx-kit/llm-providers/testing';

export interface PlainModelOptions {
  /** Where to send. The host gives it; nothing is read from the environment. */
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
}

export function createPlainModel(options: PlainModelOptions): TextModel {
  const origin = new URL(options.baseUrl).origin;
  return {
    complete: async (request: ModelRequest, signal: AbortSignal): Promise<ModelAnswer> => {
      const prompt = promptRecordOf(request);
      const failed = (code: 'timeout' | 'unreachable' | 'rejected' | 'rate-limited' | 'provider-error' | 'bad-reply' | 'truncated'): ModelAnswer => ({ status: 'failed', code, usage: { state: 'unknown' }, prompt });
      let response: Response;
      try {
        response = await fetch(`${origin}/complete`, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: options.model, instructions: request.instructions ?? '', input: request.values }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs)]),
        });
      } catch (error) {
        return failed(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable');
      }
      if (response.status === 401 || response.status === 403) return failed('rejected');
      if (response.status === 429) return failed('rate-limited');
      if (!response.ok) return failed('provider-error');
      const body: unknown = await response.json().catch(() => undefined);
      if (typeof body !== 'object' || body === null) return failed('bad-reply');
      const reply = body as { text?: unknown; refused?: unknown; cut?: unknown; inputTokens?: unknown; outputTokens?: unknown };
      const usage = typeof reply.inputTokens === 'number' && typeof reply.outputTokens === 'number' ? ({ state: 'known', inputTokens: reply.inputTokens, outputTokens: reply.outputTokens } as const) : ({ state: 'unknown' } as const);
      if (reply.refused === true) return { status: 'refused', usage, prompt };
      if (reply.cut === true) return failed('truncated');
      if (typeof reply.text !== 'string' || reply.text === '') return failed('bad-reply');
      return { status: 'ok', text: reply.text, usage, model: options.model, prompt };
    },
  };
}

const SCENARIOS: Readonly<Record<ConformanceScenario, StubReply>> = {
  'ok-known-usage': json(200, { text: 'A synthetic answer.', inputTokens: 12, outputTokens: 34 }),
  'ok-unknown-usage': json(200, { text: 'A synthetic answer.' }),
  refused: json(200, { refused: true, inputTokens: 12, outputTokens: 0 }),
  timeout: () => undefined,
  'rate-limited': json(429, {}),
  rejected: json(401, {}),
  'provider-error': json(500, {}),
  unreachable: (response) => response.destroy(),
  'bad-reply': json(200, { unexpected: true }),
  truncated: json(200, { cut: true, text: 'cut' }),
  'model-asks-for-a-tool': json(200, { unexpected: 'tool call' }),
};

export async function proveAdapter(): Promise<void> {
  const stub = await startLocalStub();
  try {
    for (const conformanceCase of CONFORMANCE_CASES) {
      await conformanceCase.run({
        model: createPlainModel({ baseUrl: stub.baseUrl, model: 'plain-model', timeoutMs: 500 }),
        arrange: (scenario) => {
          stub.reply = SCENARIOS[scenario];
        },
      });
    }
  } finally {
    await stub.close();
  }
}
```

`CONFORMANCE_CASES` run against a `ConformanceRig`, which is `{ model, arrange }`: `arrange(scenario)` makes the next call of the model behave as the scenario says. The loopback stub of `@neburyx-kit/llm-providers/testing` is a server on the loopback host that records each request and answers with the reply a test sets, so no test makes a live call. A case throws on a failure, and you can append your own case to the list.

Wrap the adapter in `createAuditedModelCall` to write one neutral event for every call: the sink, the clock and the event IDs come from the host. The call waits for the sink: it resolves only once the event is stored, and a sink that rejects refuses the call with `AuditUnavailableError` and no answer is returned. The sink owns its timeout, so write one that settles in a bounded time.

**Models that call tools.** The agent loop uses a `ToolChatModel` (a chat model that can be bound to tools), not a `TextModel`. `auditChatModel(model, hook)` wraps one so that each call writes one event, and the audited model reports the fixed name `AUDITED_MODEL_NAME`, so the loop picks the profile for audited models. The same rule holds there: a message is returned only after its event is stored, a rejecting sink refuses the call with `AuditUnavailableError`, and the sink must be bounded. The conformance cases cover `TextModel` only: they say nothing about a `ToolChatModel`, so prove a chat model with the tests of the loop that uses it (the no-egress turn and `toolListFailures` of `@neburyx-kit/agent-kit/testing`).

## Add an evaluation set

An evaluation set is two JSON documents kept apart, so the system under test is never shown what it should answer: **inputs** (cases, each with an `id` and an `input` object) and **labels** (the expectation of each case: a `value`, a `refusal` or a `ranking`). `parseEvalInputs` and `parseEvalLabels` check the shape and return the document or issues (a code and a path, never a value). `checkEvalPair` checks that the two belong together and that no input was given its answer.

```ts
import { checkEvalPair, parseEvalInputs, parseEvalLabels, setHash } from '@neburyx-kit/evals';
import { runEvalContractSuite } from '@neburyx-kit/evals/testing';

const INPUTS = { formatVersion: 1, setId: 'baskets', cases: [{ id: 'c1', input: { question: 'How many baskets are listed?' } }] };
const LABELS = { formatVersion: 1, setId: 'baskets', labels: [{ caseId: 'c1', expect: { kind: 'value', value: 3 }, slices: ['counts'] }] };

export function checkMySet(): string[] {
  const inputs = parseEvalInputs(INPUTS);
  const labels = parseEvalLabels(LABELS);
  if (!inputs.ok || !labels.ok) return ['the documents do not parse'];
  const issues = checkEvalPair(inputs.value, labels.value).map((issue) => `${issue.code} at ${issue.path}`);
  const problems = runEvalContractSuite().map((problem) => `${problem.shape}: ${problem.message}`);
  return [...issues, ...problems, `set ${setHash(inputs.value.cases.map((item) => `${item.id} ${JSON.stringify(item.input)}`))}`];
}
```

`checkEvalPair` reports `set-mismatch`, `label-without-case`, `case-without-label` and `label-in-input`: an input that holds a reserved label word as a key, or holds its own label's answer whole. The check is structural and cannot tell that an input paraphrases its answer, so review what you show the system. `setHash` names a set from the parts you give it: use one canonical line per case that holds everything that defines it (above, the id and the input; add the label too when it should change the name), so that the hash changes when the content does, and record it with every run.

`runEvalContractSuite()` checks the shipped schemas, bindings and fixtures and returns a list of problems that is empty when everything holds. A fork that adds a new document shape gives its own `folder` and `shapes`. Score and compare runs with `scoreCase`, `scoreRanking`, `bySlice` and `compareRuns`; the [`evals` README](../packages/evals/README.md) describes them.

## Add a screening matcher

`screening` compares a query name or identifier with the entries of lists the host loaded. A matcher is a pure comparison of two **normalized** strings: the query term and an entry's value. It has an `id`, a `version`, a `kind` (`name` or `identifier`) and `compare`, which returns nothing, or a score from 0 to 1 and at least one reason. The package normalizes both strings before it calls a matcher, so a matcher never sees raw text, never sees a list and never reads anything else. The explanation a result shows is built from the reason codes and their values only.

```ts
import { screen, type Matcher, type ScreeningList } from '@neburyx-kit/screening';
import { matcherContractFailures, type MatcherCase } from '@neburyx-kit/screening/testing';

/** The same words with one word dropped: a name that is a prefix of the other, in words. */
export const prefixWordsMatcher: Matcher = {
  id: 'prefix-words',
  version: '1.0.0',
  kind: 'name',
  compare: (query, candidate) => {
    if (query === candidate || query === '' || candidate === '') return undefined;
    const shorter = query.length <= candidate.length ? query : candidate;
    const longer = query.length <= candidate.length ? candidate : query;
    if (!longer.startsWith(`${shorter} `)) return undefined;
    return { score: 0.9, reasons: [{ code: 'prefix-words', detail: shorter.split(' ').length }] };
  },
};

export const PREFIX_WORDS_CASES: readonly MatcherCase[] = [
  { query: 'alpha beta', candidate: 'alpha beta gamma', expect: 'match' },
  { query: 'alpha beta', candidate: 'alpha beta', expect: 'no-match' },
  { query: 'alpha', candidate: 'alphabet', expect: 'no-match' },
  { query: 'beta', candidate: 'alpha beta', expect: 'no-match' },
];

export function proveMatcher(): string[] {
  return matcherContractFailures(prefixWordsMatcher, PREFIX_WORDS_CASES).map((failure) => `${failure.code} at ${failure.detail ?? 'the matcher'}`);
}

export function screenWithIt(lists: readonly ScreeningList[], name: string) {
  return screen(lists, { names: [name] }, { matchers: [prefixWordsMatcher] });
}
```

Pass your matchers in `options.matchers`. That list replaces the default matchers, so add `DEFAULT_MATCHERS` to it when you want the shipped ones too. `matcherContractFailures(matcher, cases)` lists how a matcher fails: `invalid-matcher` (an empty `id` or `version`, or a wrong `kind`), and on fixed probe pairs (empty text, equal and unequal text, 256 characters) `threw`, `score-out-of-range`, `reasons-missing` and `not-deterministic`, each with the index of the probe. Your own cases state `match` or `no-match` for a pair, and a pair the matcher answers the other way is listed as `case-disagrees` with its index.

Limits: `screen` bounds every run: at most 10 names and 10 identifiers a query, a terms-length ceiling, a `limit` on the matches returned and `maxComparisons`, the most matcher calls one run makes. A run the budget stopped has `matched` as a `lowerBound` and `complete` false; a count is never `exact` when a comparison was left undone. A matcher is called once for each pair, so keep its cost to a small multiple of the length of the strings. A screening result is for server-side use: the host decides what a model sees of it, and it is the host's duty never to pass a masked or unavailable value as a query term or as a list entry: `screen` cannot tell one from any other text, and a score would reveal a match.

## Expose the tools over MCP

A host that wants an MCP client to use the kit's tools does not change them: it lists the tools of its tool set and answers each call through the set's own `dispatch`, so it serves the same typed tools, over the same ports (the `Reader` behind the read dispatch, the analysis runner), with the same checks on the way in and out. The example in [`examples/mcp-server`](../examples/mcp-server/README.md) does this for one registered read tool and four analysis tools over synthetic, in-memory data, on standard input and output. It opens no network port, reads no file or environment variable and calls no model. To start it, run `pnpm install --frozen-lockfile` and then `node examples/mcp-server/src/main.ts`; a client launches it with `node`, never through `pnpm`, because `pnpm` prints a banner line on standard output that is not a protocol line.

It speaks a small, documented subset of the protocol itself and uses no SDK: the lifecycle (`initialize`, the `initialized` notification and `ping`) and two methods, `tools/list` and `tools/call`, as newline-delimited JSON-RPC 2.0. The example's README says which versions, what it refuses (batches, a `cursor`, an over-long line) and why it does not use the official SDK. A host that needs more of the protocol uses the SDK in its own dependency tree.

```ts
import type { AgentControl, ToolSet } from '@neburyx-kit/agent-kit';
import { parseToolResult, type ToolDescriptor, type ToolResult } from '@neburyx-kit/contracts';

let calls = 0;
const control = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });

/** What `tools/list` answers: the closed input schema of each descriptor, unchanged. */
export function listTools(toolSet: ToolSet, descriptors: readonly ToolDescriptor[]) {
  const byName = new Map(descriptors.map((descriptor) => [descriptor.name, descriptor]));
  return toolSet.offers().map((offer) => {
    const descriptor = byName.get(offer.name);
    if (descriptor === undefined) throw new Error(`no descriptor for ${offer.name}`);
    return { name: offer.name, description: offer.description, inputSchema: descriptor.inputSchema, _meta: { version: descriptor.version } };
  });
}

/** What `tools/call` answers: the contract result exactly as the tool returned it, as text and as structured content. */
export async function callTool(toolSet: ToolSet, name: string, args: Record<string, unknown>): Promise<{ content: [{ type: 'text'; text: string }]; structuredContent: ToolResult; isError: boolean }> {
  if (!toolSet.offers().some((offer) => offer.name === name)) throw new Error('unknown tool');
  calls += 1;
  const text = await toolSet.dispatch({ callId: `mcp-${calls}`, name, args }, control());
  const parsed = parseToolResult(JSON.parse(text));
  if (!parsed.ok) throw new Error('the tool returned a result that is not a tool result');
  return { content: [{ type: 'text', text }], structuredContent: parsed.value, isError: parsed.value.status === 'failed' || parsed.value.status === 'refused' };
}
```

What makes this safe to expose, and what the host keeps doing:

- **Typed values only.** The listed input schema is the closed schema of the descriptor, so a client cannot send a field the schema does not name (a query or a projection, for example): an extra field is refused as `invalid-arguments` before anything runs. A client can only name an offered tool and give values. A limit that a tool's schema does name, such as the `maxLength` of `find_cycles`, is a typed value held to the maximum in the schema; a client can never raise a limit of the read dispatch or of the runner. The dispatch ID of a call comes from the server (a counter), never from the client.
- **Bounded.** Every tool keeps the limits it has in the tool set: the read dispatch's page and budget limits and the analysis runner's limits and deadline. The server adds no way to raise one.
- **Counts and completion pass through.** `structuredContent` is the whole contract result: its status, output, citations, input coverage and omitted entries, with every count labelled `exact`, `estimated`, `lowerBound` or `unknown`. Nothing is summarized, rounded or dropped, so a client sees whether a result is complete. `isError` is true for a `failed` or a `refused` result.
- **Cited.** A tool that returns output cites what it rests on; the server never strips a citation.
- **Masked values stay masked.** The host decides what each tool may return. A server must never add, join or compare the values of a masked or unavailable field, and no error message may hold a value: the example answers every error with a fixed message for its code.
- **The host owns the rest.** Who may call, which tools a caller sees and how much a caller may spend are the host's decisions; they belong in the tool set (a wrapper, a dropped tool, a budget), not in the protocol layer.
