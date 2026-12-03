# @neburyx-kit/llm-providers

Ready model adapters for a host: the Anthropic Messages API, a local server that speaks the chat-completions form, and tool-chat models for an agent loop (Anthropic and
any OpenAI-compatible endpoint). Each text adapter is a `TextModel` and each chat model a `ToolChatModel` of [`@neburyx-kit/llm-runtime`](../llm-runtime/README.md), so the
audited call, recording and the conformance cases apply to them unchanged. The package takes its destination and a resolved credential from the host, reads no environment
variable and no file, and sends to the origin of the URL it is given and to no other. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

A host that wants none of these clients writes its own adapter against the ports.

## The host gives the destination and the credential

- **Destination.** `baseUrl` is required. Every call goes to its origin and under the path prefix the URL holds (`https://host/llm` sends to `https://host/llm/v1/…`; trailing slashes are dropped, so a path joins with one slash), so a gateway or proxy under a path works; a URL with a query or a fragment is refused when the model is built (`ProviderSettingError`); a redirect is not followed (the call fails as `unreachable`). A URL that is not a URL or holds user
  information makes the adapter throw `ProviderSettingError` when it is built, with a message that names the setting and never holds the value. The local-server adapter also
  needs `http` and a loopback host. The environment variables the SDKs read (`ANTHROPIC_*`, `OPENAI_*`) never change a destination, a credential or a switch.
- **Credential.** `credential` is a `CredentialSource`: a function that returns the resolved value, or `undefined`. The text adapters call it for each call, so a changed or
  removed value takes effect at once; the chat models call it once, when they are built. A value that is absent, blank or thrown by the function is a credential that cannot be used:
  a text call answers `rejected` with no request, and a chat model is `undefined`. Nothing the adapter returns or reports holds the credential or the reason.
- **Settings.** `model`, `limits` (`timeoutMs`, `maxRetries`, `maxTokens`, `effort`) and `cache` have no default in this package; the host chooses them.

## The text adapters

`createAnthropicModel(options)` sends one message to `/v1/messages`: the model, the output limit and the effort, no tool, sampling field, thinking or prefill. With `cache.enabled`,
the fixed instructions alone are the one cached system block (`ttl` `5m` sends no lifetime, `1h` names it) and the values are the user message; otherwise the prompt is one user message.
One deadline (`limits.timeoutMs`) covers the whole call, retries included; `limits.maxRetries` is the number of repeats of a failed try. The reply is read strictly: an end of turn with text is `ok`,
a refusal is `refused`, a reply cut at the token limit is `truncated`, and anything else is `bad-reply`; reply text of a refusal or a failure is kept only as `received`.

`createLocalModel(options)` sends the chat-completions form to a loopback server: the instructions as the one system message, the values as the one user message, no credential and no stream.
`thinking: 'off'` asks the chat template not to think, and `schemas` asks the server to constrain the reply to a JSON schema for the prompt ids that have one.

Both adapters answer with the failure codes of the port (`timeout`, `unreachable`, `rejected`, `rate-limited`, `provider-error`, `bad-reply`, `truncated`) and a usage that is known or unknown, never zeros.
`onFailure` receives `{ code, status?, errorType?, reason? }` once for each failed call, never any text. `reason` is `'redirect-refused'` when the service answered with a redirect (the code is still `unreachable`, so a refused redirect can be told from a dropped connection); it never holds the target of the redirect. The chat models, whose host hook has no `reason`, hand `errorCode: 'redirect-refused'` to the hook's `onFailure`; whatever it throws, the answer is unchanged.

## The tool-chat models

`createAnthropicChatModel(options)` and `createOpenAiCompatibleChatModel(options)` build a chat model and wrap it with `auditChatModel`, so every call writes one event through the `hook` (the recorder, the context
and the prompt of `llm-runtime`). They make no retry. The Anthropic one sends the effort, the output limit and, with `cache.enabled`, cache breakpoints with the lifetime; the OpenAI-compatible one posts to
`<baseUrl>/v1/chat/completions` (the base URL with its path prefix) and, with no `credential`, sends a fixed placeholder as the bearer value. The package does not change the environment: the chat frameworks can send tracing data when the
host's environment turns tracing on, so a host runs these models under the guard that switches that off.

## Conformance

Import `@neburyx-kit/llm-runtime/testing`. Each adapter's own suite runs every case of `CONFORMANCE_CASES` against a `ConformanceRig` (`{ model, arrange }`) whose `arrange(scenario)` scripts the loopback stub of
this package's `./testing` entry: `startLocalStub()` records each request and answers with the reply a test sets, `json`, `completion` and `message` build replies, `startPlainStub` gives a second destination and
`refusedUrl` a port that refuses connections. The stub listens on the loopback host only.

## API reference

Every export of `src/index.ts`. A test fails when this table and the exports disagree.

| Export | What it is for |
|---|---|
| `AnthropicChatModelOptions` | Type of the options of the Anthropic chat model: model, URL, credential, limits, cache and hook. |
| `AnthropicLimits` | Type of the timeout, retries, output limit and effort of a text adapter. |
| `AnthropicModelOptions` | Type of the options of the Anthropic text adapter. |
| `createAnthropicChatModel` | Builds the audited Anthropic chat model; `undefined` when the credential cannot be used. |
| `createAnthropicModel` | Builds the Anthropic text adapter. |
| `createLocalModel` | Builds the text adapter for a local loopback server. |
| `createOpenAiCompatibleChatModel` | Builds the audited chat model for an OpenAI-compatible endpoint. |
| `CredentialSource` | Type of the function that returns the resolved credential. |
| `Effort` | Type of the effort names the Anthropic adapters send. |
| `LocalModelOptions` | Type of the options of the local-server adapter. |
| `OpenAiCompatibleChatModelOptions` | Type of the options of the OpenAI-compatible chat model. |
| `ProviderFailure` | Type of what `onFailure` receives: the code, the status, a short error type and the redirect-refused reason. |
| `ProviderSettingError` | Error thrown when an adapter is built with a URL it refuses. |

## Testing entry reference

Every export of `src/testing/index.ts`, shipped for forks and hosts. A test fails when this table and the exports disagree.

| Export | What it is for |
|---|---|
| `completion` | Builds a reply in the chat-completions form. |
| `json` | Builds a stub reply with a status and a JSON body. |
| `LocalStub` | Type of the recording stub: base URL, bodies, headers, URLs, the reply a test sets and close. |
| `message` | Builds a reply in the Messages form. |
| `refusedUrl` | Gives the URL of a loopback port that refuses connections. |
| `startLocalStub` | Starts the recording stub on the loopback host. |
| `startPlainStub` | Starts a second loopback server with a fixed reply, for another destination. |
| `StubReply` | Type of a function that writes a stub's reply. |
| `StubServer` | Type of a started loopback server: base URL, port and close. |
