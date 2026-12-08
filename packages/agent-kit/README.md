# @neburyx-kit/agent-kit

The agent loop, for any host. It runs one tool-calling turn on deepagents in which the host owns tool dispatch, the budgets and the answer: the loop asks for a tool by name and arguments, the host answers, and a turn
produces an answer only through one final tool that the host checks. Its own code opens no connection, reads no file and holds no key. The agent framework it builds on can send tracing data when the environment turns tracing on; this package's guard deletes every such variable from the process environment at load and at the start of each turn, unless the host opts in (see "The framework guard"). Runtime dependencies:
`@neburyx-kit/contracts`, `@neburyx-kit/graph-analysis`, `@neburyx-kit/llm-runtime`, `deepagents`, `langchain`, `@langchain/core` and `zod`. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## The loop

`runAgent(options)` runs one turn. The host gives it a `ToolChatModel` (the audited chat model of `@neburyx-kit/llm-runtime` is the intended one), a system text, the user's text, the `ToolOffer`s the model may use,
a `ToolDispatch`, a host-owned `AgentControl`, the call ceiling `maxCalls` and the name of the final tool, and an `AbortSignal`.

- **Only the offered tools.** The model is bound to the offered tools alone: deepagents' own tools (`DEFAULT_TOOL_NAMES`) are removed by a profile that `registerProfiles()` registers once, and filtered again out of every
  request. A call to any other name is refused before the host is asked, and the model reads "This tool is not available now."
- **The host dispatches.** For an offered tool whose arguments fit its schema the loop calls `dispatch({ callId, name, args }, control)`; the text returned is what the model reads. Arguments that do not fit are not
  dispatched: the model reads a fixed sentence with nothing of the framework's error. Calls of one response run one after another. An error the dispatch throws ends the turn and is thrown from `runAgent` as it was.
- **Refused calls are reported.** With the optional `onRefused` hook the host hears of every call the loop refuses without asking `dispatch`, one after another in the order of the response, between the dispatches of the calls before and after it, and before the model reads the
  refusal. A report is `{ callId, reason, name? }`: `reason` is `unknown-tool`, `invalid-arguments`, `reserved-for-answer`, `tool-limit` or `turn-stopped`, and `name` is there only when it is a name that was offered
  (a made-up name is never passed on). No argument, value or error text is carried. A hook that throws or rejects ends the turn like a dispatch that throws: `control.stop` is set, no further model call is made, no later
  call is reported and the error is thrown from `runAgent`. The fixed sentence the loop returns for a call after a dispatch failed is not itself a report. Without the hook nothing changes.
- **The last call is kept for the final tool.** On the last call `maxCalls` allows, or once a dispatch sets `control.answerOnly`, only the final tool is offered and run. A dispatch sets `control.stop` to end the turn.
- **A request that does not fit.** With `beforeCall` the host sees the text of each request before it counts as a call and can refuse it. The loop then first replaces earlier read results that the newest one repeats
  line for line by `SUPERSEDED_TEXT`, then offers the final tool only, then leaves out the newest reads one at a time (telling the host through `onTrim` how many reads stay) and refuses the request when nothing more can be
  left out. An answer is never left out.
- **How a turn ended.** `AgentRun.end` is `answered`, `refused`, `budget`, `stopped`, `call-limit` or `no-tool-call`, by the first that holds. The text the model writes is never returned as an answer.

## The framework guard

The framework (LangChain and LangSmith) sends a trace of a run (the question, the data read, the model's replies) to a tracing service when `LANGSMITH_*` or `LANGCHAIN_*` variables ask for it, and logs payloads when `LANGCHAIN_VERBOSE` is set. The guard makes that impossible from the environment:

- **At load and at each turn.** Importing the package, or `./testing`, first runs `clearTracingVariables()`, which deletes every variable whose name matches `^(LANGSMITH|LANGCHAIN)_` (any case) from the real `process.env`, before the framework is evaluated. `runAgent` runs it again before it creates the agent, which catches a variable set after the load. Only those names are touched; every other variable reads, writes, enumerates and is inherited as before.
- **Opt-in.** A host that wants traces reads its own switch with `readTracingOptIn(env, switchName)` (the name is the host's; `on` opts in, `off`, empty, blank and absent do not, anything else is a problem that names the switch) and calls `applyTracingSetting(optIn)`. Traces are passed on only when the switch is on and `LANGSMITH_TRACING` is `true` and `LANGSMITH_API_KEY` and `LANGSMITH_ENDPOINT` are set; the endpoint is required so the framework never falls back to a service URL or key in a file of the user's home folder. Then only `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`, `LANGSMITH_ENDPOINT` and `LANGSMITH_PROJECT` stay in the environment; every other matching variable (including `LANGCHAIN_*`) stays out. `tracingNotice(outcome, switchName)` is the line to log at start: it names variables and never a value.
- **The test.** `runNoTracingEgressTurn` from `@neburyx-kit/agent-kit/testing` runs a host's complete tool turn on a stub model with the variables set, records every request (`fetch`, `http`, `https`) and every logged line (the console and the standard output and error streams), waits for the framework's pending callbacks and restores the stubs, the tracing variables and the guard's own state; a host asserts both lists are empty. This package's own suite runs it, and runs the same turn with the guard's clear removed to show the test sees a trace.
- **What keeps it in force.** One source file, `src/framework-guard.ts`, names the variables; a test fails any other source file that does, or that writes to the environment. Another test fails the package if a file that loads the framework does not begin with the import of the load module, if the load module does not call the guard at its top, or if `runAgent`'s file does not call it.

## Descriptors

`createDescriptorRegistry()` is an in-memory registry of tool descriptors. `register(input)` parses the value with the contract of `@neburyx-kit/contracts` (kinds `read`, `analysis` and `screening`), refuses what the
contract refuses and a second descriptor under a name already held, and holds the rest by name. It holds no implementation.

## The tool set

`createToolSet(options)` is the host's object for the tools a turn offers. A tool is a `ToolImplementation`: a contract descriptor (parsed on registration, any kind), the description the model reads, the strict Zod schema of its
arguments and `run`, which returns a contract `ToolResult`. A tool is refused when its descriptor fails the contract, when the input schema is not a closed object (`additionalProperties: false`) or when the Zod schema is not
strict or does not name the same properties: a tool takes typed values only.

- **Dispatch ID and name.** Every tool gets a dispatch ID of its own (`tool-1`, `tool-2`, or one the host supplies that does not look like a tool name and is not in use). The model sees and asks for the offered name, never the ID.
  `offers()` gives the `ToolOffer`s and `dispatch` is the `ToolDispatch` that runs them. A request for a name the set does not offer goes to the host's `fallback`, or the model reads `UNKNOWN_TOOL_TEXT`.
- **Results are checked.** Arguments are checked against the Zod schema, and a result must parse as a contract result and meet the descriptor's output schema; otherwise the model reads a `failed` result with the code
  `invalid-arguments`, `invalid-result` or `output-mismatch`. An error a tool throws is thrown from `runAgent` as it was.
- **Starter and host tools.** `addStarter` registers a tool as shipped and `addHost` adds the host's own beside them. Names never shadow the host's: when a host tool or a name in `reserved` (the host's configured intents) has the
  name of a starter tool, the starter tool is omitted (default) or, with `onCollision: 'alias'`, offered as `<name>_starter`, `<name>_starter_2` up to `_9`, the first that collides with nothing; with none it is omitted. A request
  for the shared name never reaches the starter tool.
- **Replace, wrap, drop.** `replace(name, tool)` swaps the implementation of a starter tool when the replacement keeps the name, kind and both schemas and does not lower the version (`schema-changed` and the codes of
  `checkVersionChange` otherwise). `wrap(name, wrapper)` puts a wrapper in front of the tool: it gets the arguments, the control and the inner run, and may refuse, limit or log; a later wrapper runs outside an earlier one, and
  wrappers stay when the tool is replaced. `drop(name)` removes the tool. These three refuse a name the set does not hold (`not-held`) and change nothing then.
- **Versions.** A descriptor version is a Semantic Versioning version. `checkVersionChange(previous, next)` returns `name-changed`, `kind-changed`, `major-required` (a changed input or output schema needs a higher major
  version) or `version-lowered`.
- **The contract harness.** `toolContractFailures(tool, { descriptor, valid, invalid })` from `@neburyx-kit/agent-kit/testing` runs a tool, starter or replacement, through the cases of the tool it stands for and lists each failure.
- **The catalogue check.** `catalogueFailures(descriptors, { expected, lookupNames })` lists an `answer` tool, a lookup (by `lookupNames`, or by default a name with `lookup` as an underscore-separated part), a duplicate name
  and, with `expected`, each missing or extra name.

## The read dispatch

`createReadDispatch(options)` is the host's typed dispatch for read tools, built for one turn. The host gives it the operations it registered (`OperationDescriptor`s of `@neburyx-kit/contracts`), its `Reader` (the host's gate),
the turn's `Budget`, an `AbortSignal`, the bindings of read tool names to operations, optional `maxPages`, `pageSize` and `deadlineMs`. It opens no connection and reads no file.

- **The host fixes the operation.** A binding is `{ operation, version? }` and is resolved when the dispatch is built: a name or version that is not registered leaves the tool without an operation (`readThrough` answers
  `refused` with `no-operation`, and `tool()` builds nothing); no version over several registered versions throws `ReadDispatchError` (`ambiguous-version`). A request is made of the binding, the parameters a tool produced and the
  host's limits; the model's text never names an operation, and a parameters object that names one is refused like any field the schema does not hold.
- **Typed parameters, closed.** Parameters are checked with the operation registry of the contracts before any read, without conversion (a string where a number is asked is refused): `invalid-parameters`, or `invalid-request`
  for a request that is malformed (`parameters` not an object, an empty `continuation`). A bound operation whose parameter schema has a node that can hold an object and is not closed (`additionalProperties: false`), at any depth,
  makes the dispatch throw `ReadDispatchError` (`open-parameters`, the operation and the path), so a field the schema does not name is refused before the reader is called, whatever it is called.
- **Every read is charged.** One unit of the dimension `READS` is spent from the budget before each request to the reader. A refused spend ends the read: `refused` with `budget` when no page was read, otherwise `partial` with
  the pages read, their coverage, `notRead: [{ code: 'budget' }]` and the `continuation` that requested the page not read.
- **Pages are bounded and merged honestly.** `maxPages` (a whole number from 1 to 20, default 5; both are starting figures, and a host may lower it but never raise it past 20) is how many pages one read follows, and a read stopped by it labels what is left `lowerBound` or `unknown`, never exact. A read that ends with a continuation left is `ok` with it. The pages of one continuation chain
  must be disjoint: a `Reader` must not return an element or relationship twice across them, or the sums below overstate. A continuation can come from a model's arguments (`toContinuation`), so a `Reader` must refuse one it did not issue for that operation and those parameters. Merged coverage keeps the pages' scope: `retrieved` is summed and takes the weakest quality that stays
  true (all `exact` is `exact`; `exact` with `lowerBound`, `lowerBound`; `exact` with `estimated`, `estimated`; `lowerBound` with `estimated` or any `unknown`, `unknown`; past the contract's ceiling `lowerBound` at the ceiling, or
  `unknown` when an estimate is in the sum); `notRetrieved` is the last page's value as a `lowerBound` (`unknown` when that page only estimated it); `uncounted` is the last page's, because the read stops following pages at one
  that has any. Pages whose coverage scope changes stop the read `partial` with `coverage-scope-changed`. A single page is returned as it came. `data` is kept only for a single page.
- **What the reader returns is checked.** Every page is parsed with `parseReadResult`. A first page that is `refused` or `failed` is the result; a first page that breaks the contract is `failed` (`invalid-read-result`). A later page
  that is `refused`, `failed` or broken stops the read `partial` with the earlier pages and the continuation that requested it; a later `partial` page is merged with its own `notRead` and `continuation`. A reader that rejects,
  an abort included, rejects out of `readThrough`.
- **A read tool from a spec.** `dispatch.tool(spec)` gives a `ToolImplementation` (see the tool set) for a `ReadToolSpec` (descriptor, description, argument schema, `toParameters`, optional `toContinuation`, `toResult`, which is given the read and the model's arguments), or
  `undefined` when its tool has no matching operation, so the host adds it with `addStarter` only when it can serve it. A `refused` or `failed` read is the same tool result and `toResult` is not called.

## The expand tool

`expand` is a read tool that lists the entities one step from an entity and the relationships to them, in a bounded batch of pages. It sends no query text: the model gives an entity (`sourceId`, `entityType`, `stableId`), optional `neighbourTypes`, `relationshipTypes`,
`direction` (`out`, `in` or `any`), a time window (`from` and `to`, UTC instants, either alone) and the `continuation` of an earlier result. Duplicate types, impossible dates and a window that ends before it starts are refused with `invalid-arguments`
before any read. The host's operation and `Reader` own authorization, the one-hop expansion, the filters and the page bound; a call follows at most `maxPages` pages of the host's page size, and the tool never raises either.

The result lists `neighbours` and `edges` as the reader returned them (each edge keeps its `ref`, ends, `direction` and the optional role and times), carries the dispatch's merged coverage as its `coverage`, the `continuation` when more can be read, and `facets`
only when the reader gave valid ones for a read that kept one page. A result with no neighbour and no edge cites one coverage record: `recordCoverage` is the host's function that records the result's coverage line and returns its key (`c` and digits), so two empty results
get two keys (a key of another form makes the tool answer `failed` with `invalid-coverage-key`, so the host's evidence store must key coverage records that way); the key is also in `output.coverageKey`, and the host keeps the record in the evidence set of the answer.

```ts
import { EXPAND_OPERATION, EXPAND_TOOL_NAME, createExpandToolSpec, createReadDispatch, createToolSet } from '@neburyx-kit/agent-kit';
import { EXPAND_CONTRACT_CASES, expandBehaviourFailures, toolContractFailures } from '@neburyx-kit/agent-kit/testing';

// register the operation, bind the tool name to it, and add the tool only when it can be served
const dispatch = createReadDispatch({ operations: [EXPAND_OPERATION], reader, budget, signal, bindings: { [EXPAND_TOOL_NAME]: { operation: EXPAND_OPERATION.name } }, maxPages: 2, pageSize: 25 });
const tool = dispatch.tool(createExpandToolSpec({ recordCoverage: (coverage) => evidence.recordCoverage(coverage) }));
const tools = createToolSet();
if (tool !== undefined) tools.addStarter(tool);

// a fork that replaces the tool runs both suites on its own build
const contract = await toolContractFailures(myTool, EXPAND_CONTRACT_CASES);
const behaviour = await expandBehaviourFailures({ toolFor: (testReader, limits) => buildMyTool(testReader, limits) });
```

`EXPAND_CONTRACT_CASES` holds the arguments the schemas agree on; `expandBehaviourFailures` runs the known answer (the requests the reader gets, coverage and the reader's facets), filters, paging with a continuation, the rules a schema cannot state, an empty result and another source over a synthetic graph it builds, and lists each case that failed. The wrong-source check expects the reader to refuse, as the synthetic reader does.

## The element retrieval tool

`get_elements` fetches entities and relationships by reference. The library ships its descriptor (`GET_ELEMENTS_DESCRIPTOR`: name `get_elements`, version `1.0.0`, kind `read`, cost class `low`), the operation a host registers
(`GET_ELEMENTS_OPERATION`) and `createGetElementsSpec({ record })`, the `ReadToolSpec` of the tool. A host registers the operation with its `Reader`, binds the tool name to it and adds the tool built from the spec:

```ts
const dispatch = createReadDispatch({ operations: [GET_ELEMENTS_OPERATION], reader, budget, signal, bindings: { get_elements: { operation: 'get_elements' } } });
const tool = dispatch.tool(createGetElementsSpec({ record: evidence.record }));
if (tool !== undefined) tools.addStarter(tool);
```

- **Arguments.** `entities` (element references `{ sourceId, entityType, stableId }`) and `relationships` (evidence references of the contracts: `stored`, `aggregate`, `derived` without its `supporting` list, `via`). At least one reference is
  required and at most `MAX_REFERENCES` (25, a starting figure) in all, counted before exact repeats are removed. A `derived` reference is found by its rule, rule version and ends; the edge a reader returns for it carries its own
  supporting evidence. The operation's parameters hold both arrays and enforce the same shapes and bound; a model's text never becomes query text, and a stable ID is only a value.
- **The reader is the gate.** It reads only the requested references, inside the investigation's one source and read-only, and validates and authorizes every reference it is given (both legs of a `via` reference and the entity references inside a `derived` or `aggregate` one included) before it returns an
  element. A call that holds a reference it refuses is refused as a whole (`refused`, with the reader's code) and returns no element. A reference it cannot resolve and one it may not show must get the same outcome (both omitted, or both refused with one code such as `not-available`), so probing references reveals nothing about what exists; the tool adds no per-reference status and never echoes the references it was asked for. The dispatch checks the shape of parameters and results, not that returned references were requested.
- **Result.** `output` is `{ nodes, edges }` exactly as the reader gave them (roles and values from the host's mapping, an aggregate kept as an aggregate), with the read's coverage unchanged. A reference with no element is absent.
  A partial read keeps every `notRead` entry as `omitted`; a read that ends with a continuation left (the page limit, or a page with uncounted elements) is `partial` with `more-available`, because the tool has no way to continue.
- **Citations.** The read result has no key, so the host gives `record`: a synchronous function that stores the read record and the coverage record the tool hands it (`listed` is exactly the returned references) and returns the
  `{ readKey, coverageKey }` the result cites, unique across the host's evidence set. A refused or failed result calls it not at all.
- **Checking a replacement.** `getElementsContractCases` (from `@neburyx-kit/agent-kit/testing`) is the descriptor with the arguments that must be accepted and refused; run a tool through it with `toolContractFailures`.

## The find_cycles tool

`createFindCyclesTool({ runner, projection, signal? })` makes the `find_cycles` tool (version `1.0.0`, kind `analysis`, cost class `medium`) over the cycle finder of `@neburyx-kit/graph-analysis`. The host owns three things: a runner whose registry holds `findCycles`, a `projection` function that returns the subgraph to search (already retrieved, bounded and of one source, through the host's own gate), and an optional signal. The model supplies only two typed arguments, `maxLength` (a whole number from 1 to 8) and `increasingTime` (a boolean); anything else, a projection, a query or a limit included, is refused by the tool set as `invalid-arguments` before the projection function or the runner is called.

The result is `ok` when the run finished, `partial` with `omitted` (each code and count the run gave) when a limit stopped it, and `refused` with only the run's code when it was refused; a request error of the runner (an unregistered algorithm, a projection that fails the contract) is `failed` with its code, and any other error is thrown. The output is `{ cycles, cycleCount }`: each cycle lists its `length`, its `nodes` in walk order and the `edges` it uses; `cycleCount` is `exact` with scope `input` when the run finished and `lowerBound` (the number listed) when it did not. On `ok` and `partial` results the citations are one `element` citation for each distinct edge reference of the cycles and always a `coverage` citation with the key `FIND_CYCLES_COVERAGE_KEY` (`analysis-input`), so a result with no cycle still names what it rests on; the result's `coverage` is the run's input coverage (a `refused` or `failed` result carries neither). The key is the tool's own. A host that checks answers against these citations remaps the coverage citation and its coverage record to one unique `c<number>` key (the form the checked-answer text accepts), built from the result's `coverage`, before it hands them over. `findCyclesContractCases` from `./testing` holds the descriptor and the arguments the tool must accept and refuse, for `toolContractFailures`.

## The rank_and_group tool

`createRankAndGroupTool({ runner, projection, signal? })` makes the `rank_and_group` tool (version `1.0.0`, kind `analysis`, cost class `high`): the most central nodes of the host's subgraph, each with the community it is in. The host owns three things: a `runner` whose registry holds both `CENTRALITY_ALGORITHMS` and `louvainCommunities` of `@neburyx-kit/graph-analysis`, a `projection` function that returns the subgraph (already retrieved, bounded and of one source, through the host's own gate; the model never supplies it) and an optional `signal` that cancels the call. The model gives only `measure` (`degree`, `betweenness` or `pagerank`; default `pagerank`), `top` (1 to 100; default 10), `seed` (0 to 4294967295; default 0) and `resolution` (0.1 to 10; default 1); any other argument is refused before the tool runs.

The tool starts the chosen measure (given only `top`) and Louvain (given only `seed` and `resolution`) at the same time over the same projection, runner and signal, so the host's deadline bounds the whole call and the worker never waits for the ranking. Both runs settle before the tool answers.

The output is `{ measure, ranking, groups, rankingDone, groupsDone, nodeCount, rankedCount, groupCount }`. Each `ranking` row is `{ node, rank, score, group }` with `group` the id of the node's community, or `null` for a node that is in none. `groups` lists at most 25 communities (`MAX_GROUPS`), largest first, each `{ id, size, members }` with at most 20 members listed (`MAX_GROUP_MEMBERS`) and `size` the true size. The counts are labelled: `nodeCount` is exact; `rankedCount` and `groupCount` are exact when their part was done and `unknown` when it was not, and `groupCount` counts all communities, listed or not. The citations are each counted edge once, then a coverage citation with the key `RANK_AND_GROUP_COVERAGE_KEY`, and `coverage` is the projection's input coverage.

- `ok`: both runs finished.
- `partial`: a limit or the deadline stopped one run; the other's results are returned and `omitted` is one entry with the code that stopped the missing part (`rankingDone` or `groupsDone` is `false`, its list is empty and its count is `unknown`). A ranking without groups has `null` in every `group`.
- `refused`: both runs were stopped (the code is the measure's), or the call was cancelled (`cancelled`) before the runs finished; nothing is returned. A signal that aborts after both runs have finished does not change the result: the finished result is returned.
- `failed`: the runner refused the request (an unregistered algorithm, a projection that fails the contract), with its code. Any other error is thrown, after both runs have settled.

```ts
import { CENTRALITY_ALGORITHMS, createAlgorithmRegistry, createAnalysisRunner, louvainCommunities } from '@neburyx-kit/graph-analysis';
import { createRankAndGroupTool, createToolSet } from '@neburyx-kit/agent-kit';

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([...CENTRALITY_ALGORITHMS, louvainCommunities]) });
const tools = createToolSet();
tools.addStarter(createRankAndGroupTool({ runner, projection: () => currentSubgraph() }));
```

Check a replacement with `rankAndGroupContractCases` (from `@neburyx-kit/agent-kit/testing`) and `toolContractFailures`.

## The find_paths tool

`find_paths` is a read tool that finds the simple paths between two entities of one source, within a hop limit and a path limit. The model gives `from` and `to` (they must differ and share a source), optional `maxHops` (from 1 to 8, default 4), optional `maxPaths` (from 1 to 50, default 10; the path figures are starting figures) and the `continuation` of an earlier result. The tool sends both bounds on every request, never query text; the host's operation and `Reader`
own authorization, the search and the bounds, and a call follows at most `maxPages` pages of the host's page size.

The reader ends a read that stopped at the path limit with a `partial` result, the code `limit-paths`, a count label and a continuation, and one that left out a longer path with `limit-path-length` and an `unknown` count; the result carries them as `omitted` and copies the reader's coverage as it is: a reader that stops at a limit must not label what it left out `exact`. `output.paths` lists the paths the reader gave in `data.paths` that really connect `from` to `to` (no repeated node, within `maxHops` edges, each edge joining its neighbours and every
element among the nodes and edges returned); a path that does not is dropped, and more valid paths than `maxPaths` leave the first `maxPaths` with `paths-over-limit` (`PATHS_OVER_LIMIT_CODE`) and the exact count dropped. `data` survives only for one retained page, so an `ok` page with
a continuation, which the dispatch follows up to `maxPages`, loses `paths` and leaves the merged `nodes` and `edges`; readers should therefore end a path-limit stop with `partial` and a continuation. A result with no node and no edge cites a coverage record
as in `expand` (`recordCoverage` gives its key; a key of another form makes the tool answer `failed` with `invalid-coverage-key`).

```ts
import { PATHS_OPERATION, PATHS_TOOL_NAME, createPathToolSpec, createReadDispatch, createToolSet } from '@neburyx-kit/agent-kit';
import { PATH_CONTRACT_CASES, pathBehaviourFailures, toolContractFailures } from '@neburyx-kit/agent-kit/testing';

// register the operation, bind the tool name to it, and add the tool only when it can be served
const dispatch = createReadDispatch({ operations: [PATHS_OPERATION], reader, budget, signal, bindings: { [PATHS_TOOL_NAME]: { operation: PATHS_OPERATION.name } }, maxPages: 2, pageSize: 25 });
const tool = dispatch.tool(createPathToolSpec({ recordCoverage: (coverage) => evidence.recordCoverage(coverage) }));
const tools = createToolSet();
if (tool !== undefined) tools.addStarter(tool);

// a fork that replaces the tool runs both suites on its own build
const contract = await toolContractFailures(myTool, PATH_CONTRACT_CASES);
const behaviour = await pathBehaviourFailures({ toolFor: (testReader, limits) => buildMyTool(testReader, limits) });
```

A host that lets the model narrow a search by relationship type passes `relationshipTypes: [...]` (the types the source allows, at least one, each a non-empty string, none twice; any other list makes `createPathToolSpec` throw `invalid-relationship-types`) and registers `pathsOperationFor(types)` instead of `PATHS_OPERATION`. The tool then also offers an optional `relationshipTypes` argument: a list of those types with none twice. A value outside the list, a type twice, a list that is not an array and an item that is not a string are refused with the set's `invalid-arguments` before any read. The request always carries the types the read may follow: the model's subset, or every given type when the model gave none or an empty list. The operation and the tool's descriptor carry the types as an enum (the embedded schema has no uniqueness keyword, so the tool's argument check refuses a type twice) under the version `1.1.0` (`PATHS_TYPED_VERSION`); without the option nothing changes. `pathContractCasesFor(types)` (in `./testing`) holds the contract cases of the typed tool; `pathBehaviourFailures` keeps its own fixtures and judges the tool without the option.

`PATH_CONTRACT_CASES` holds the arguments the schemas agree on; `pathBehaviourFailures` runs the known paths (requests sent, coverage), the hop and path limits and their labelled partial results, paging, the rules a schema cannot state, a result with no
path, a path the reader made up and another source over a synthetic graph it builds, and lists each case that failed.

## List screening

`createScreenListTool({ lists, matchers?, maxComparisons? })` makes `screen_list`, a tool of kind `screening` for server-side use, over lists the host loaded and checked with `@neburyx-kit/screening` (`lists` may be a function that
returns them each time). It reads no file and makes no call. The comparison budget of one run is the host's `maxComparisons`, never an argument of the model. Its input is a closed object: `names` and `identifiers` (at most 10 each), optional `listIds` (at most 20), `threshold` (0 to 1) and `limit` (1 to 100); an unknown
property is refused with the set's `invalid-arguments` before the tool runs. A query the engine refuses (no term, a term with no letter or digit, a term over 256 characters) is refused with its code, such as `no-terms` or `empty-term`. With no list loaded it refuses with `no-list-loaded`, and with a named list that is
not loaded, `list-not-loaded`; it never screens fewer lists than were asked for. The result is `ok` when the run was complete and every match fits the limit. Otherwise it is `partial`: `not-returned` counts the
matches past the limit (`exact`, or `lowerBound` when the run stopped) and `not-compared` is an `unknown` count when the comparison budget stopped the run; both counts have the scope `not-retrieved`. Each match carries the list's `listId`, `version` and
provenance, the entry, the matcher, the score and the reasons; a `screening` result needs no citations, the list's provenance and version are its source. The tool's contract cases are `SCREEN_LIST_CASES` in
`./testing`; a replacement runs them through `toolContractFailures`. A host that loads no list drops the tool with the set's `drop`.

The host decides what a model sees of the result. The set's `render` may return a fixed text while the host keeps the whole result; the model then reads only the fixed text.

## The entity search tool

`search_entities` finds entities by the value of a searchable property. The library ships `searchEntitiesDescriptor(searchable)` (name `search_entities`, version `1.0.0`, kind `read`, cost class `low`; `property` is an `enum` of the host's list), the operation a host registers
(`SEARCH_ENTITIES_OPERATION`) and `createSearchEntitiesSpec({ searchable, recordCoverage, pageSize, maxPages })`, the `ReadToolSpec` of the tool. The host gives the dispatch and the spec the same `pageSize` and `maxPages`:

```ts
const options = { pageSize: 5, maxPages: 5 };
const dispatch = createReadDispatch({ operations: [SEARCH_ENTITIES_OPERATION], reader, budget, signal, bindings: { search_entities: { operation: 'search_entities' } }, ...options });
const tool = dispatch.tool(createSearchEntitiesSpec({ searchable: ['alpha', 'beta'], recordCoverage: evidence.recordCoverage, ...options }));
if (tool !== undefined) tools.addStarter(tool);
```

- **Arguments.** `property` (one of the host's searchable names), `value` (a non-empty string of at most `MAX_VALUE_LENGTH` code points, 256, a starting figure) and an optional `continuation` that only a reader issued. The operation's parameters are `property` and `value`; the
  continuation travels as the request's continuation. A model's text never becomes query text: `x' OR 1=1` is only a value. How a value matches (exact or normalized) is the host operation's rule.
- **The cap.** One call returns at most `MAX_NODES` nodes (25, a starting figure). The spec refuses at construction, with `SearchConfigError`, a `pageSize` times `maxPages` above it, an empty, blank or repeated list, and a page setting that is not a whole number of at least 1, so a read cannot hold more nodes than the cap.
  If the dispatch is built with other limits and a reader returns more, the result is `failed` with `over-cap` and no node. A read that ends with a continuation left (the page limit, or a page with uncounted elements) is `partial` with `more-available` and `output.continuation`;
  give it back with the same property and value to read the next batch, which loses no node and repeats none.
- **The reader is the gate.** It reads only inside the investigation's one source and read-only, validates and authorizes the property and every element it returns, refuses a continuation it did not issue for that operation and those parameters, and keeps the pages of one chain disjoint.
  A masked or unavailable value never matches: a masked field is never an oracle. A match the reader may not show and one that does not exist must give the same outcome and the same counts, so searching reveals nothing about what is hidden; the tool adds no per-element status, counts no hidden match and never echoes the value searched.
- **Result.** `output` is `{ nodes, continuation?, coverageKey? }`, nodes as the reader gave them (roles and values from the host's mapping, masked or unavailable values kept as such), each cited by an `element` citation. A read that returns a relationship is `failed` with `unexpected-element` (checked before `over-cap`).
- **Coverage.** The result's coverage is the read's, unchanged. A search reader puts in it what the contract defines: `retrieved` and `notRetrieved` count relationships loaded, so a page of nodes only may carry `retrieved` exact 0 and `notRetrieved` `unknown`. The only measure of how many matches were seen and how many may remain
  is the `more-available` signal and the continuation; no match total is invented. A `partial` read keeps every `notRead` entry as `omitted`, with its continuation and no `more-available` added.
- **Citations.** A result with no node cites one coverage record: `recordCoverage(coverage)` is a synchronous function that stores it and returns its key (`c` and digits; another form makes the result `failed` with `invalid-coverage-key`), also in `output.coverageKey`. It is called once for each such result.
- **Checking a replacement.** `searchEntitiesContractCases(searchable)` (from `@neburyx-kit/agent-kit/testing`) is the descriptor for a list with the arguments that must be accepted and refused; run a tool through it with `toolContractFailures`. The descriptor's version covers its shape; the `enum` is the host's data, so a replacement is built and checked with the same list.
## The flow_summary tool

`createFlowSummaryTool({ runner, projection, signal?, clock? })` makes the `flow_summary` tool (version `1.1.0`, kind `analysis`, cost class `medium`): where value gathers (fan-in), spreads (fan-out) or only passes through (rapid movement) among the retrieved elements in a time window. The host owns four things: a runner whose registry holds both `fanInOutWindowed` and `rapidMovement` (a runner without one gives `failed` with `unknown-algorithm`), a `projection` function that returns the subgraph (already retrieved, bounded and of one source, through the host's own gate; called once, and both runs use its result), an optional signal, and an optional `clock` (milliseconds from any fixed point; the host passes the clock it gave the runner).
The model supplies only typed arguments: `windowStart` and `windowEnd` (instants; at least one, and a missing one leaves the window open on that side and is not sent to either algorithm), `minLinks` (a whole number from 1 to the largest whole count) and `maxDelaySeconds` (a whole number from 0 to 31536000), both required, and optionally `minAmount` (an amount of one unit) and `linkRole`. Anything else, a projection, a query or a limit included, is refused by the tool set as `invalid-arguments` before anything runs.

- **The two signals.** The tool runs `fan_in_out_windowed` (direction `both`) and then `rapid_movement` on the one projection. The fan signal counts every directed link with the role, in the window; the rapid movement signal counts only links that carry an amount. The two rest on the same links only when the host passes value-carrying links or a `linkRole` that selects them, and a link with an amount but no time of its own is counted by neither and shows as `missing-time` in the `skipped` list of each run.
- **Units.** `rapidMovement` holds one entry per node and unit; amounts of different units are never added, and `minAmount` filters its own unit only.
- **The window.** A window with neither end is `failed` with `invalid-arguments` by the tool set. A folded edge without complete member data counts in the fan by its observed span (`fan_in_out_windowed` 1.1.0) and is still left out of the rapid movement run as `member-data-unavailable`. A reversed window is `failed` with `invalid-settings`, and neither the projection function nor the runner is called. A day that does not exist is `failed` with `invalid-settings` from the fan algorithm.
- **Output.** `{ fanIn, fanOut, rapidMovement, skipped }`: each entry is the finding's payload (`node`, and `direction`, `status` and `counterparts`, the certain counterparts' full references, a list not cut and bounded by the projection's `maxElements`, each a node of the projection, or `unit` and `moved`) with its `counts`, each count keeping its label; `skipped` holds `fan` and, when the rapid movement run took place, `rapidMovement`, each the entries the runner gave that run. The citations are one `element` citation for each distinct link the entries rest on and a `coverage` citation with the key `FLOW_SUMMARY_COVERAGE_KEY` (`analysis-input`), which a host remaps to a unique `c<number>` key as it does for `find_cycles`; the result's `coverage` is the input's.
- **Completion.** The result is `ok` when both runs finished. It is `partial` when a run was cut short, with the entries that were finished and `omitted` entries prefixed by the run: `fan-<code>` for each code the fan run left undone and `rapid-movement-<code>` for the rapid movement run's codes or its refusal code, each keeping its count label when it had one. A fan run that is partial still lets the rapid movement run start. Any refusal of the fan run (`limit-elements`, `limit-edges`, `limit-steps` in its first pass, `deadline`, `member-data-unavailable`, `cancelled`) makes the tool `refused` with that code, and the second run is not started; a cancellation before the runs have finished, or after the fan run and before the rapid movement run starts (whether or not time is left for it), makes it `refused` with `cancelled` and no finding; a signal that aborts after the rapid movement run has resolved does not change the result. A request error of the runner is `failed` with its code, and any other error is thrown.
- **The deadline is the tool's.** It is measured from just before the fan run's request, from the clock the tool shares with the runner; the rapid movement run gets what is left, as a whole number of milliseconds, and when less than one is left that run is not started and the result is `partial` with `rapid-movement-deadline`, and `skipped` has no `rapidMovement`.

`flowSummaryContractCases` from `./testing` holds the descriptor and the arguments the tool must accept and refuse, for `toolContractFailures`; `flowSummaryBehaviourFailures({ toolFor })` runs the rules a schema cannot state against a replacement and returns each failed case.

## The starter analysis runner

`createStarterAnalysisRunner(options?)` makes the library's `AnalysisRunner` for the four starter analysis tools. Its registry holds exactly the algorithms those tools run (the cycle finder, the three centrality measures, the Louvain communities, the windowed fan-in and fan-out, the rapid movement and the shared identifiers) and no other, so a host builds the runner once and hands it to `createFindCyclesTool`, `createRankAndGroupTool`, `createFlowSummaryTool` and `createSharedIdentifiersTool` without naming `@neburyx-kit/graph-analysis`. The options are the library's runner options except the registry (`limits`, `clock`, `maxWorkers`, `workerUrl`). The package also re-exports the library's `DEFAULT_LIMITS`, `LIMIT_CEILINGS` and `DEFAULT_MAX_WORKERS`, and the types `Limits`, `LimitSettings` and `AnalysisRunner`, so a host can read the starting figures and ceilings it configures.

## Budgets

A run budget (`createRunBudget`) is created once; each turn begins its own budget from it (`beginTurn`), and `createTurnBudget` makes one with no run behind it. A budget holds integer limits by dimension; a dimension with
no limit is unlimited. A spend is refused, and nothing is debited from the turn or the run, when it would pass either limit. Pass a turn budget to `runAgent` as `budget`: the loop spends `modelCalls` before each model
call (a refusal ends the turn with `budget`) and `toolCalls` before each tool request other than the final tool (a refusal tells the model so and leaves only the final tool offered). A host spends any other dimension
of its own name from its dispatch through the same budget.

## The checked answer tool

`createCheckedAnswer(check)` makes the one way a turn produces an answer. The host's dispatch routes the final tool's requests to its `handle`; `check` receives the arguments and returns an accepted value or the sentence
the model reads. An accepted answer is held once, sets `control.answered` and `control.stop`, and the loop ends before the next model call; `value()` returns it.

## The shared identifiers tool

`createSharedIdentifiersTool({ runner, project, roles, limits?, runnerLimits?, signal? })` makes the tool `shared_identifiers` (kind `analysis`, cost class `medium`, version `1.0.0`) for the tool set. `runner` is a `@neburyx-kit/graph-analysis` runner whose registry holds `sharedIdentifiers` (pass the limit settings the runner was built with as `runnerLimits`, so `limits` are checked against its own ceilings; a limit above a ceiling the tool was not told about would throw from the runner on every run); `project` is the host's function from the arguments and the control to a projection, or to `{ ok: false, code }`: how the projection is built, through the host's own gate, is the host's business. `roles` are the host's fixed `actorRole`, `identifierRole` and optional `valueKey`. The model supplies only `{ basis? }` (`node`, `value` or `both`, default `both`); it never gives a query, a role, a limit or a projection. Roles or limits that are not valid (limits are checked against `runnerLimits`, the shipped ceilings when it is not given) make `createSharedIdentifiersTool` throw `SharedIdentifiersToolError` with `invalid-options`, and no tool is made.

**Result.** `ok` when the run is complete: `{ groups, skipped, valueKeyConfigured }`, the groups of the basis asked for (each `{ basis, identifiers, actors, value?, counts }`, in the algorithm's order), citations that are the evidence of the groups returned (each edge once) and the input coverage. A result with no group also cites `{ kind: 'coverage', key: 'shared_identifiers.input' }`. `partial` when the run stopped at the step limit, with `omitted`; `refused` with the runner's code (`limit-steps`, `deadline`, `cancelled`, ...); `failed` with `projection-refused` when `project` refuses and `invalid-projection` when the projection fails the runner's check. An error `project` throws is thrown as it was. With no `valueKey`, `valueKeyConfigured` is false and only node groups exist. `sharedIdentifiersContractCases` (from `@neburyx-kit/agent-kit/testing`) are the cases for `toolContractFailures`.

## API reference

| Export | What it is |
|---|---|
| `runAgent` | Runs one deepagents turn over exactly the tools given, asking the host for each tool |
| `AgentRun` | What a turn reports: the end, the tools offered and assembled per request, the calls, and the counts of refused, trimmed, reserve-refused and stubbed |
| `AgentRunOptions` | The model, the texts, the offers, the dispatch, the control, the limits and the optional `budget`, `beforeCall`, `onTrim` and `onRefused` |
| `AgentEnd` | How a turn ended: `answered`, `refused`, `budget`, `stopped`, `call-limit` or `no-tool-call` |
| `AgentControl` | The host-owned object a dispatch and the loop share: `stop`, `answerOnly`, `answered`, `calls` and `extra` |
| `ToolOffer` | A tool the model is offered: name, description and the Zod schema of its arguments |
| `ToolRequest` | What the model asked for: the call's ID, the offered name and arguments that fit the schema |
| `ToolRefusal` | What `onRefused` is given for a refused call: `callId`, `reason` and, for an offered name, `name` |
| `RefusalReason` | Why a call was refused: `unknown-tool`, `invalid-arguments`, `reserved-for-answer`, `tool-limit` or `turn-stopped` |
| `ToolDispatch` | The host's answer to a request: `(request, control) => Promise<string>`, the text the model reads |
| `registerProfiles` | Registers, once, the profile that removes deepagents' own tools, for the audited model and a bare model of each provider |
| `AUDITED_PROFILE_KEY` | The profile key of the audited model: the prefix of `AUDITED_MODEL_NAME`, so the pair cannot drift |
| `PROFILE_KEYS` | The keys `registerProfiles` registers |
| `DEFAULT_TOOL_NAMES` | The names deepagents adds on its own, none of which is ever offered or run |
| `clearTracingVariables` | Deletes every `LANGSMITH_*` and `LANGCHAIN_*` variable from the environment it is given (the process environment by default), keeping the variables an opt-in passed on; runs at load and at each turn |
| `isTracingVariable` | Whether a name is one the guard deletes, in any case |
| `applyTracingSetting` | Applies the host's opt-in: nothing passes with it off, only the supported variables with it on and the required ones set |
| `readTracingOptIn` | Reads the host's switch, whose name the host gives: `on` or `off`, anything else is a problem naming the switch |
| `tracingNotice` | The line a host logs at start, naming variables and never a value |
| `TracingOutcome` | The state of the setting (`off`, `incomplete` or `on`), the names found, the names ignored and the names missing |
| `SUPERSEDED_TEXT` | What stands in a request for an earlier read result that the newest one repeats |
| `createDescriptorRegistry` | An empty in-memory registry of tool descriptors |
| `DescriptorRegistry` | The registry: `register`, `get` and `list` in name order |
| `RegisterResult` | A descriptor held, or the issues that refused it |
| `DUPLICATE_NAME_CODE` | The issue code for a name already held |
| `createRunBudget` | A budget for a run that several turns spend from |
| `createTurnBudget` | A budget for one turn with no run behind it |
| `InvalidBudgetError` | Thrown for a limit that is not a whole number of at least zero, or a name that is empty |
| `MODEL_CALLS` | The dimension the loop spends before each model call |
| `TOOL_CALLS` | The dimension the loop spends before each tool request other than the final tool |
| `Budget` | `spend(dimension, amount)`: debits the turn and its run, or nothing |
| `RunBudget` | A budget that also begins a turn budget |
| `BudgetLimits` | Integer limits by dimension name |
| `SpendResult` | A spend accepted, or refused by the turn's limit, the run's limit or an invalid spend |
| `createToolSet` | An empty set of tools: register, replace, wrap, drop, offer and dispatch |
| `ToolSet` | The set: `addStarter`, `addHost`, `replace`, `wrap`, `drop`, `offers`, `entries` and `dispatch` |
| `ToolSetOptions` | The set's `render`, `fallback` and `reserved` names |
| `ToolImplementation` | A tool: descriptor, description, strict Zod schema and `run` |
| `ToolRun` | The function that runs a tool with arguments and the control and returns a contract result |
| `ToolWrapper` | A function that runs in front of a tool with the inner run |
| `AddOptions` | A host-supplied dispatch ID |
| `StarterOptions` | A host-supplied dispatch ID and the collision choice |
| `CollisionChoice` | `omit` or `alias` |
| `ToolEntry` | A held tool: dispatch ID, origin, descriptor name and offered name |
| `SetResult` | A change made, or the issues that refused it |
| `UNKNOWN_TOOL_TEXT` | What the model reads for a name the set does not offer and no fallback answers |
| `createReadDispatch` | Builds the typed read dispatch of one turn: bindings, parameter checks, charged reads, bounded pages and honest merges |
| `ReadDispatch` | The dispatch: `readThrough` and `tool` |
| `ReadDispatchOptions` | The operations, reader, budget, signal, bindings, `maxPages` and the host's limits |
| `ReadBinding` | The operation, and optionally its version, a read tool is bound to |
| `ReadOptions` | The continuation to resume a read from |
| `ReadToolSpec` | What builds a read tool: descriptor, description, argument schema, `toParameters`, `toContinuation` and `toResult` |
| `ReadDispatchError` | Thrown when the dispatch is built with a schema left open, an ambiguous version or an invalid limit |
| `ReadDispatchErrorCode` | `open-parameters`, `ambiguous-version` or `invalid-limit` |
| `READS` | The budget dimension spent before each request to the reader |
| `DEFAULT_MAX_PAGES` | How many pages one read follows when the host sets no `maxPages` (5, a starting figure) |
| `MAX_PAGES_CEILING` | The most pages one read may follow (20, a starting figure); a host may lower `maxPages`, never raise it past this |
| `GET_ELEMENTS` | The name of the element retrieval tool and of its operation |
| `GET_ELEMENTS_DESCRIPTOR` | The tool's descriptor: a read tool with a closed input of references and an output of nodes and edges |
| `GET_ELEMENTS_OPERATION` | The operation a host registers for the tool, with closed parameters |
| `MAX_REFERENCES` | The most references one call may name (25, a starting figure) |
| `createGetElementsSpec` | The `ReadToolSpec` of the tool, built with the host's recorder of the evidence a result cites |
| `SEARCH_ENTITIES` | The name of the entity search tool and of its operation |
| `SEARCH_ENTITIES_OPERATION` | The operation a host registers for the tool: closed parameters `property` and `value` |
| `searchEntitiesDescriptor` | The tool's descriptor for a list of searchable properties; throws `SearchConfigError` for an empty, blank or repeated list |
| `createSearchEntitiesSpec` | The `ReadToolSpec` of the tool, built with the searchable list, the host's coverage recorder and the page settings of its dispatch |
| `SearchEntitiesOptions` | The options of `createSearchEntitiesSpec` |
| `SearchConfigError` | Thrown for a searchable list or page setting that cannot build the tool |
| `MAX_VALUE_LENGTH` | The longest value one search may carry, in code points (256, a starting figure) |
| `MAX_NODES` | The most nodes one search call may return (25, a starting figure) |
| `GetElementsOptions` | The recorder the spec is built with |
| `GetElementsRecorder` | Stores a read's records and returns the keys the result cites |
| `checkVersionChange` | The issues that stop one descriptor from being the next version of another |
| `createStarterAnalysisRunner` | Makes the runner of the four starter analysis tools, with the algorithms they run registered and no other |
| `StarterAnalysisRunnerOptions` | The library's runner options except the registry |
| `DEFAULT_LIMITS` | The library's starting limits for an analysis run |
| `LIMIT_CEILINGS` | The library's ceilings, above which a limit is refused |
| `DEFAULT_MAX_WORKERS` | The default bound on the workers of one runner |
| `Limits` | The limits of an analysis run |
| `LimitSettings` | The limits a request or a runner may set |
| `AnalysisRunner` | The library's runner: `run(request)` |
| `createFindCyclesTool` | Makes the `find_cycles` tool from the host's runner, projection function and optional signal |
| `findCyclesDescriptor` | The descriptor of `find_cycles`: its name, version, kind, cost class and both schemas |
| `FindCyclesToolOptions` | The runner, the projection function and the optional signal |
| `FIND_CYCLES_COVERAGE_KEY` | The key of the coverage citation every `find_cycles` result carries |
| `MAX_CYCLE_LENGTH` | The longest `maxLength` the tool accepts (8) |

| `createScreenListTool` | Makes the `screen_list` tool over the lists the host loaded |
| `ScreenListOptions` | The host's lists, or a function that returns them, and optional matchers and comparison budget |
| `SCREEN_LIST_DESCRIPTOR` | The descriptor of `screen_list`: kind `screening`, cost class `medium`, version 1.0.0 |
| `SCREEN_LIST_NAME` | The name of the tool: `screen_list` |
| `NO_LIST_LOADED_CODE` | The code of the refusal when the host loaded no list |
| `LIST_NOT_LOADED_CODE` | The code of the refusal when a named list is not loaded |
| `NOT_RETURNED_CODE` | The code of the omitted matches past the limit |
| `NOT_COMPARED_CODE` | The code of the omitted comparisons of a run the budget stopped |
| `createFlowSummaryTool` | Makes the `flow_summary` tool from the host's runner, projection function, optional signal and optional clock |
| `flowSummaryDescriptor` | The descriptor of `flow_summary`: its name, version, kind, cost class and both schemas |
| `FlowSummaryToolOptions` | The runner, the projection function, the optional signal and the optional clock |
| `FLOW_SUMMARY_COVERAGE_KEY` | The key of the coverage citation every `flow_summary` result carries |
| `createRankAndGroupTool` | Makes the `rank_and_group` tool from the host's runner, projection function and optional signal |
| `rankAndGroupDescriptor` | The descriptor of `rank_and_group`: its name, version, kind, cost class and both schemas |
| `RankAndGroupToolOptions` | The runner, the projection function and the optional signal |
| `RANK_AND_GROUP_COVERAGE_KEY` | The key of the coverage citation every `rank_and_group` result carries |
| `MAX_RANKED` | The most nodes the ranking lists, and the largest `top` the tool accepts (100) |
| `MAX_GROUPS` | The most communities the result lists (25) |
| `MAX_GROUP_MEMBERS` | The most members listed for one community (20) |
| `catalogueFailures` | What a tool catalogue must not hold, and the names it misses or adds |
| `CatalogueFailure` | One failure of the catalogue check |
| `CatalogueFailureCode` | `answer-tool`, `lookup-tool`, `duplicate-name`, `missing` or `unexpected` |
| `CatalogueOptions` | The expected names and the lookup names |
| `createCheckedAnswer` | Makes the checked answer tool from the host's `check` |
| `CheckedAnswer` | The tool: `handle` for the final tool's requests and `value` for the accepted answer |
| `AnswerCheck` | The host's verdict: an accepted value or the sentence the model reads |
| `ACCEPTED_TEXT` | What the model is told when an answer was accepted |
| `ALREADY_ANSWERED_TEXT` | What the model is told when the final tool is asked for again after an answer |
| `EXPAND_TOOL_NAME` | The name of the `expand` tool |
| `EXPAND_OPERATION` | The operation descriptor a host registers: the entity and the optional filters, closed at every depth |
| `createExpandToolSpec` | Builds the `ReadToolSpec` of `expand` from the host's `recordCoverage` |
| `ExpandToolOptions` | The host's `recordCoverage` function |
| `PATHS_TOOL_NAME` | The name of the `find_paths` tool |
| `PATHS_DEFAULT_MAX_HOPS` | The hop limit when the model gives none (4) |
| `PATHS_MAX_HOPS_CEILING` | The most hops a request may ask for (8) |
| `PATHS_DEFAULT_MAX_PATHS` | The path limit when the model gives none (10) |
| `PATHS_MAX_PATHS_CEILING` | The most paths a request may ask for (50) |
| `PATHS_OVER_LIMIT_CODE` | The code of the omission for valid paths dropped beyond `maxPaths` |
| `PATHS_OPERATION` | The operation descriptor a host registers: the two entities and the hop and path bounds, closed at every depth |
| `createPathToolSpec` | Builds the `ReadToolSpec` of `find_paths` from the host's `recordCoverage` |
| `PathToolOptions` | The host's `recordCoverage` function and the optional `relationshipTypes` the tool may narrow by |
| `pathsOperationFor` | The operation descriptor to register when the tool narrows by relationship type: `PATHS_OPERATION` with the types as an enum, version `1.1.0` |
| `PATHS_TYPED_VERSION` | The version of the operation and the tool descriptor when relationship types are given (`1.1.0`) |
| `PATHS_INVALID_RELATIONSHIP_TYPES_CODE` | The code in the error `createPathToolSpec` and `pathsOperationFor` throw for a list of types that cannot be an enum |
| `createSharedIdentifiersTool` | Makes the tool `shared_identifiers` over a runner and the host's projection function |
| `SharedIdentifiersToolOptions` | The runner, `project`, the roles, the optional limits, `runnerLimits` and signal |
| `SharedIdentifiersRoles` | The actor role, the identifier role and the optional value key |
| `SharedIdentifiersArgs` | The arguments the model gives: `basis` |
| `SharedIdentifiersBasis` | `node`, `value` or `both` |
| `SharedIdentifiersProjection` | What `project` returns: the projection, or a refusal code |
| `SharedIdentifiersToolError` | Thrown when the tool is built with roles or limits it must not serve |
| `SharedIdentifiersToolErrorCode` | `invalid-options` |

## Testing entry reference

`@neburyx-kit/agent-kit/testing` is shipped code for a host or a fork that wants to prove its own tool list. It opens no connection, reads no file and imports no test runner.

| Export | What it is |
|---|---|
| `runNoTracingEgressTurn` | Runs a host's tool turn with the tracing variables set and returns every request made and every line logged, with the stubs put back |
| `EgressOptions` | The variables, the optional setting to apply, the turn and when the variables are set |
| `EgressRecord` | What the turn returned, the requests and the logged lines |
| `resetTracingGuardForTest` | Forgets what the guard found, so a test can run more than once in a process |
| `awaitAllCallbacks` | The framework's wait for pending callbacks, such as a trace waiting to be sent |
| `toolListFailures` | The failures of the tool lists of a turn: a tool sent that is not allowed, a framework tool assembled that is neither allowed nor a known removed one, an allowed tool missing from the first request, and a tool sent besides the final one on the last call |
| `ToolListCheck` | What the check compares: the allowlist, the known removed tools, the assembled and sent names of each request and the last-call rule |
| `KNOWN_REMOVED_FRAMEWORK_TOOLS` | The tools deepagents always assembles and its exclusion removes before the model sees them |
| `fakeModel` | The scripted chat model of the framework's test helpers |
| `AIMessage` | The framework's reply message, for scripting a model |
| `GUARDED_PACKAGES` | The packages whose versions the allowlist suite was run against |
| `recordMismatches` | The guarded packages whose installed version differs from the record |
| `recordProblems` | The guarded packages whose version in the lockfile differs from the record, or that resolve to no or several versions |
| `pinProblems` | The direct guarded dependencies of a package file that are missing or not an exact version |
| `lockVersions` | The resolved versions of each package in the packages block of a lockfile |
| `updateRecord` | Writes the record from the lockfile only when each guarded package resolves to one version and the guarded suites passed |
| `getElementsContractCases` | The descriptor of `get_elements` with the arguments a tool must accept and refuse, for `toolContractFailures` |
| `searchEntitiesContractCases` | The descriptor of `search_entities` for a searchable list, with the arguments a tool must accept and refuse, for `toolContractFailures` |
| `sharedIdentifiersContractCases` | The descriptor and the arguments to accept and refuse for `toolContractFailures` on the shared identifiers tool |
| `createMemoryReader` | A `Reader` that serves named operations from pages a test gives it, with continuations and a log of the requests |
| `MemoryReader` | The in-memory reader: a `Reader` with the `log` of requests served |
| `MemoryOperation` | A function from parameters to an outcome |
| `MemoryOutcome` | The pages an operation gives, or a refusal or failure to return as it is |
| `MemoryPage` | One page: elements, coverage and optional data |
| `findCyclesContractCases` | The contract of `find_cycles`: its descriptor and the arguments it must accept and refuse |


| `SCREEN_LIST_CASES` | The contract cases of `screen_list`: its descriptor and the arguments it must accept and refuse |
| `flowSummaryContractCases` | The contract of `flow_summary`: its descriptor and the arguments it must accept and refuse |
| `flowSummaryBehaviourFailures` | The cases of `flow_summary` a schema cannot state, run over a synthetic projection: the three signals and their citations, units, the reversed window, a run cut short, a refused fan run, the deadline and a cancellation; each failed case, by code and name |
| `FlowSummaryBehaviourCode` | The codes of the behaviour failures |
| `FlowSummaryBehaviourFailure` | One failed case: a code and the case's name |
| `FlowSummaryBehaviourFixture` | What a fork supplies: its tool built over the runner, projection function, signal and clock the suite gives it |
| `rankAndGroupContractCases` | The contract of `rank_and_group`: its descriptor and the arguments it must accept and refuse |
| `toolContractFailures` | The failures of a tool against its contract: a changed descriptor, arguments wrongly refused or accepted, a disagreeing schema, a result that is not a contract result |
| `ContractCases` | The contract descriptor and the valid and invalid arguments a tool must pass |
| `ContractFailure` | One failure: a code and the case or issue it concerns |
| `ContractFailureCode` | The codes the harness uses |
| `EXPAND_CONTRACT_CASES` | The contract cases a replacement of `expand` must pass with `toolContractFailures` |
| `expandBehaviourFailures` | Runs the known answer (requests sent, coverage, facets), filters, paging, semantic refusals, empty result and source cases against an `expand` tool and lists the failures |
| `ExpandBehaviourFixture` | What a fork supplies: its tool built over the suite's reader and limits |
| `ExpandBehaviourFailure` | One failed case: a code and its name |
| `ExpandBehaviourCode` | The codes the behaviour suite uses |
| `PATH_CONTRACT_CASES` | The contract cases a replacement of `find_paths` must pass with `toolContractFailures` |
| `pathContractCasesFor` | The contract cases of `find_paths` built with `relationshipTypes`: those of `PATH_CONTRACT_CASES` and a subset, an empty list and the whole list, a type outside the list, a list that is not an array and an item that is not a string |
| `pathBehaviourFailures` | Runs the known paths, limits, partial labels, paging, semantic refusals, empty result, made-up path and source cases against a `find_paths` tool and lists the failures |
| `PathBehaviourFixture` | What a fork supplies: its tool built over the suite's reader and limits |
| `PathBehaviourFailure` | One failed case: a code and its name |
| `PathBehaviourCode` | The codes the path behaviour suite uses |

The record is `tool-guard-versions.json` in the package folder. `pnpm --filter @neburyx-kit/agent-kit update:tool-guard` runs the guarded suites and, only if they pass, writes it; set
`AGENT_KIT_UPDATE_TOOL_GUARD=1` to skip the checks that compare the record with the tree while it is being updated.
