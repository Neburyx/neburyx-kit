# @neburyx-kit/llm-runtime

The model ports and the audited call, for any host. It defines `TextModel` (prompt in, text out, with token counts) and `ToolChatModel` (a chat model that can call
tools, for an agent loop), an audited wrapper that writes one neutral audit event for every model call, recording and replay of a model run, and the conformance
cases a model adapter must pass. Its own code opens no connection, reads no file and holds no key (the chat-model framework it builds on can send tracing data when the host's environment turns tracing on; see the audited tool-chat model below): a host (or the optional provider package) supplies the model, the sink, the
clock and the event IDs. Runtime dependencies: `@neburyx-kit/contracts` and `@langchain/core`. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## The text model

A `TextModel` has one method, `complete(request, signal)`. A `ModelRequest` holds a prompt id, a version, optional fixed `instructions` (the one cached block) and the
`values` that change with each call, and nothing else: no tool and no sampling field. The answer is one of three states, handled with an exhaustive switch:

| Status | Holds |
|---|---|
| `ok` | `text`, `usage`, the `model` that answered and the `prompt` record |
| `refused` | `usage`, the `prompt` record and optionally the `received` text |
| `failed` | a `code` from `FAILURE_CODES`, optionally a `usage`, the `prompt` record and optionally the `received` text |

A usage is `{ state: 'known', inputTokens, outputTokens, cacheReadTokens?, cacheWriteTokens? }` or `{ state: 'unknown' }`, the contract's own shape. `inputTokens` is
what the provider counts after the last cache breakpoint, and a cache count the provider did not state is absent, never zero. `received` is the text a reply held when it
was turned into a refusal or a failure; it is for the host's own record of calls and never reaches an event. A prompt record is the id, the version and the SHA-256 of
the fixed instructions, never of the values.

## The audited call

`createAuditedModelCall({ model, modelRef, sink, now, newEventId })` wraps a text model. Every call writes exactly one `AuditEvent` of the contract with a `model-call`
record, on success, refusal and failure, and a call that throws is recorded before the error is rethrown: as `failed` with the failure `provider-error`, or as `cancelled`
(result `failed`) when the call's signal was aborted. An answer whose prompt record differs from the one sent is recorded as `failed` with `prompt-mismatch` and rejects with
`AuditUnavailableError`, as does an event the contract refuses (such as a model name it cannot hold); the answer is then never returned. A prompt id or version the event
cannot hold is refused with a `RangeError` before anything is sent. A count that is not a whole non-negative number is recorded as unknown usage (a cache count is left out).

The wrapper reads no clock and makes no random ID: `now` returns an instant as the contract writes it and `newEventId` returns an event ID. The sink is the host's
`AuditSink`; a call can carry its own `sink` in its context so that the host's adapter adds the scope it holds (who, which investigation, which run) to the event it stores.
The call waits for the sink: `record` resolves only once the event is stored, and nothing is returned before it does. A sink that rejects refuses the call with
`AuditUnavailableError`, whatever the answer was (or whatever error the model call threw), and the answer is never returned; there is no option that keeps it. The error
holds no text: its fields are `code`, `eventId` and `usage` (the counts the event holds, for a host that still counts the cost of the discarded call), and its `cause`
is the error the model call threw or, when the model answered, the sink's rejection. The call has no timeout of its own while it waits: the sink owns its bound, so a host
sink must settle (resolve or reject) in a time the host can accept. `onProviderAnswer` of the call context runs only after the sink has resolved, and never for an answer that is refused. The event holds no prompt, question, reply or error text.
`asProvider(context)` gives the same call as a `TextModel` for one context.

## The audited tool-chat model

`auditChatModel(model, hook)` wraps a `ToolChatModel` (a LangChain chat model) so that each call it makes writes one event through a `CallRecorder`
(`createCallRecorder`). The hook names the prompt id and version, the configured `modelRef`, who asked (`context`), an optional `trace` that receives what was sent
and received, an optional prompt-cache time to live, and an optional `onFailure` that receives the event ID and the class and codes of the error before the event is written,
so a host can keep the detail the neutral event has no field for. A model bound to tools by `bindTools` is another audited model. A call returns no message when its event is not stored: a sink that rejects refuses it with `AuditUnavailableError`, as for the text call, and `trace.received` is called only after the sink has resolved (a refused call ends the trace with the audit failure and no text). The model's name is always
`AUDITED_MODEL_NAME`, so that an agent loop picks the profile registered for audited models and never one of a provider. The thinking blocks of earlier replies are
taken out of what is sent, and cache breakpoints are added only when the hook asks. The wrapper does not suppress the framework's own tracing: a host must run it under the guard that switches that off.

## Recording and replay

`recordingModel(inner, budget, now)` counts every call before it is made, never passes the budget (`BudgetReached`), keeps the answer to each question in the form
`replayModel` reads, and reports usage with the median and the 95th percentile of call times. `replayModel(answers)` answers from a recording with no key and no network;
a question with no entry is answered as a failed call.

## Conformance cases for an adapter

Import `@neburyx-kit/llm-runtime/testing`. `CONFORMANCE_CASES` run against a `ConformanceRig` (`{ model, arrange }`): `arrange(scenario)` makes the next call of the model
behave as the scenario says (one of `CONFORMANCE_SCENARIOS`: known and unknown usage, a refusal, each failure code, and a model that asks for a tool, which is `bad-reply`).
A fork writes a rig for its adapter and runs every case; a case throws on a failure, and a fork can append its own case to the list. `createScenarioRig` is the in-memory
adapter: a fixture model that answers each scenario as a conforming adapter must, with `overrides` and `wrap` for showing that a wrong adapter fails. `createFixtureModel`
answers a request from a table of replies keyed by `id@version`, and throws `MissingFixtureReplyError` when none is scripted.

## API reference

Every export of `src/index.ts`. A test fails when this table and the exports disagree.

| Export | What it is for |
|---|---|
| `AUDITED_MODEL_NAME` | The fixed name an audited chat model reports, with one colon and the prefix `audited`. |
| `AuditedCallContext` | Type of who asked and where an event goes (action, actor, trace, optional sink and answer callback). |
| `AuditedModelCall` | Type of the audited call: `modelRef`, `call` and `asProvider`. |
| `AuditedModelFailure` | Error a failed audited chat call rethrows, with a failure code. |
| `AuditedModelHook` | Type of what an audited chat model needs: recorder, context, prompt, model reference and optional trace, cache and failure callback. |
| `AuditedModelOptions` | Type of the options of an audited text call. |
| `AuditUnavailableError` | Error when a call could not be recorded (the event cannot be built, the sink rejected it, or the prompt differs); the answer is discarded; it holds no text, and the event ID and the counts when the sink rejected the event. |
| `auditChatModel` | Wraps a tool-chat model so each call writes one event. |
| `BudgetReached` | Error a recording model throws when a call would pass the budget. |
| `CallOutcome` | Type of how one call ended, as an event records it. |
| `CallRecorder` | Type of the recorder that builds and hands over one event per call. |
| `CallRecorderOptions` | Type of the sink, clock and event-ID source a recorder needs. |
| `CallTrace` | Type of the host's record of one chat call. |
| `createAuditedModelCall` | Wraps a text model so each call writes one event. |
| `createCallRecorder` | Builds a recorder over a sink, a clock and an event-ID source. |
| `failureCodeOf` | Maps an error thrown by a call to a failure code. |
| `failureDetailOf` | Reads the class and short codes of an error, never its message. |
| `FailureCode` | Type of the seven failure codes of a call. |
| `FailureDetail` | Type of the class and codes of an error. |
| `FAILURE_CODES` | The seven failure codes. |
| `ModelAnswer` | Type of the answer of a text model: ok, refused or failed. |
| `ModelRequest` | Type of the request of a text model. |
| `percentileOf` | The value at a share of a list of times, by nearest rank. |
| `PromptRecord` | Type of the id, version and instruction hash of a prompt. |
| `promptRecordOf` | Builds the prompt record of a request. |
| `Recording` | Type of a recording run: its model, answers and usage. |
| `recordingModel` | Wraps a text model for a recording run within a budget. |
| `REPLAY_MODEL` | The model name a replayed answer carries. |
| `ReplayAnswer` | Type of what a recording holds for one question. |
| `replayModel` | A text model that answers from a recording. |
| `systemTextOf` | The text of the system messages of a call. |
| `TextModel` | Port: prompt in, text out, with token counts. |
| `TokenUsage` | Type of a call's usage, the contract's shape. |
| `ToolChatModel` | Port: a chat model that can be bound to tools. |
| `Usage` | Type of the totals of a recording run. |
| `usageOf` | Reads a chat reply's usage metadata, with cached tokens taken out of the input count. |
| `withCacheMarkers` | Copies messages with cache breakpoints at the system text and the last message. |
| `withoutEarlierThinking` | Copies messages without the thinking blocks of the earlier replies. |
| `withoutThinking` | Copies messages without any thinking block. |

## Testing entry reference

Every export of `src/testing/index.ts`, shipped for forks and hosts. A test fails when this table and the exports disagree.

| Export | What it is for |
|---|---|
| `ConformanceCase` | Type of one named case that runs against a rig. |
| `CONFORMANCE_CASES` | The cases an adapter must pass. |
| `ConformanceRig` | Type of what an adapter's test supplies: the model and `arrange`. |
| `ConformanceScenario` | Type of one scenario name. |
| `CONFORMANCE_SCENARIOS` | The scenarios the cases cover. |
| `createFixtureModel` | A text model that answers from a table of replies. |
| `createScenarioRig` | The in-memory adapter and its rig. |
| `DEFAULT_FIXTURE_MODEL` | The model name a fixture model answers with. |
| `FixtureModel` | Type of a fixture model, with the requests it received. |
| `FixtureOptions` | Type of the replies and model name of a fixture model. |
| `FixtureReplies` | Type of the table of replies. |
| `FixtureReply` | Type of one scripted reply. |
| `MissingFixtureReplyError` | Error when no reply is scripted for a call. |
| `replyKey` | Builds the `id@version` key of a reply. |
| `SCENARIO_REPLIES` | The reply the in-memory adapter gives for each scenario. |
