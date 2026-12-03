# @neburyx-kit/agent-kit

The agent loop, for any host. It runs one tool-calling turn on deepagents in which the host owns tool dispatch, the budgets and the answer: the loop asks for a tool by name and arguments, the host answers, and a turn
produces an answer only through one final tool that the host checks. Its own code opens no connection, reads no file and holds no key. The agent framework it builds on can send tracing data when the environment turns tracing on; this package's guard deletes every such variable from the process environment at load and at the start of each turn, unless the host opts in (see "The framework guard"). Runtime dependencies:
`@neburyx-kit/contracts`, `@neburyx-kit/llm-runtime`, `deepagents`, `langchain`, `@langchain/core` and `zod`. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## The loop

`runAgent(options)` runs one turn. The host gives it a `ToolChatModel` (the audited chat model of `@neburyx-kit/llm-runtime` is the intended one), a system text, the user's text, the `ToolOffer`s the model may use,
a `ToolDispatch`, a host-owned `AgentControl`, the call ceiling `maxCalls` and the name of the final tool, and an `AbortSignal`.

- **Only the offered tools.** The model is bound to the offered tools alone: deepagents' own tools (`DEFAULT_TOOL_NAMES`) are removed by a profile that `registerProfiles()` registers once, and filtered again out of every
  request. A call to any other name is refused before the host is asked, and the model reads "This tool is not available now."
- **The host dispatches.** For an offered tool whose arguments fit its schema the loop calls `dispatch({ callId, name, args }, control)`; the text returned is what the model reads. Arguments that do not fit are not
  dispatched: the model reads a fixed sentence with nothing of the framework's error. Calls of one response run one after another. An error the dispatch throws ends the turn and is thrown from `runAgent` as it was.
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

## Budgets

A run budget (`createRunBudget`) is created once; each turn begins its own budget from it (`beginTurn`), and `createTurnBudget` makes one with no run behind it. A budget holds integer limits by dimension; a dimension with
no limit is unlimited. A spend is refused, and nothing is debited from the turn or the run, when it would pass either limit. Pass a turn budget to `runAgent` as `budget`: the loop spends `modelCalls` before each model
call (a refusal ends the turn with `budget`) and `toolCalls` before each tool request other than the final tool (a refusal tells the model so and leaves only the final tool offered). A host spends any other dimension
of its own name from its dispatch through the same budget.

## The checked answer tool

`createCheckedAnswer(check)` makes the one way a turn produces an answer. The host's dispatch routes the final tool's requests to its `handle`; `check` receives the arguments and returns an accepted value or the sentence
the model reads. An accepted answer is held once, sets `control.answered` and `control.stop`, and the loop ends before the next model call; `value()` returns it.

## API reference

| Export | What it is |
|---|---|
| `runAgent` | Runs one deepagents turn over exactly the tools given, asking the host for each tool |
| `AgentRun` | What a turn reports: the end, the tools offered and assembled per request, the calls, and the counts of refused, trimmed, reserve-refused and stubbed |
| `AgentRunOptions` | The model, the texts, the offers, the dispatch, the control, the limits and the optional `budget`, `beforeCall` and `onTrim` |
| `AgentEnd` | How a turn ended: `answered`, `refused`, `budget`, `stopped`, `call-limit` or `no-tool-call` |
| `AgentControl` | The host-owned object a dispatch and the loop share: `stop`, `answerOnly`, `answered`, `calls` and `extra` |
| `ToolOffer` | A tool the model is offered: name, description and the Zod schema of its arguments |
| `ToolRequest` | What the model asked for: the call's ID, the offered name and arguments that fit the schema |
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
| `createCheckedAnswer` | Makes the checked answer tool from the host's `check` |
| `CheckedAnswer` | The tool: `handle` for the final tool's requests and `value` for the accepted answer |
| `AnswerCheck` | The host's verdict: an accepted value or the sentence the model reads |
| `ACCEPTED_TEXT` | What the model is told when an answer was accepted |
| `ALREADY_ANSWERED_TEXT` | What the model is told when the final tool is asked for again after an answer |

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

The record is `tool-guard-versions.json` in the package folder. `pnpm --filter @neburyx-kit/agent-kit update:tool-guard` runs the guarded suites and, only if they pass, writes it; set
`AGENT_KIT_UPDATE_TOOL_GUARD=1` to skip the checks that compare the record with the tree while it is being updated.
