# Changelog

## Unreleased

## 0.2.1 - 2026-12-04

### Changed

- Names `@neburyx-kit/contracts` 0.2.0, where 0.2.0 of this package named 0.1.0. No code changed.

## 0.2.0 - 2026-12-03

### Changed

- **Breaking for hosts: the audit now fails closed.** A sink that rejects used to be ignored and the answer returned; now the audited text call and the audited chat model wait for the sink and reject with `AuditUnavailableError` when it rejects, on every path (an answer, a refusal, a failure, a thrown or cancelled call), and return no answer. There is no option to keep the old behaviour. The error carries `eventId` and `usage` (counts only, no text) and a `cause`: the error the model call threw or, when the model answered, the sink's rejection. A host sink must resolve only once the event is stored and settle in a bounded time: the call waits for it.
- **Breaking for hosts: the answer callbacks run later.** `onProviderAnswer` of the call context and `trace.received` of the chat hook now run only after the sink has resolved, and never for an answer whose event was not stored; a refused chat call ends its trace with the audit failure and no text. `CallRecorder.record` takes an optional last argument, the error that ended the call.

## 0.1.0 - 2026-12-03

### Added

- First release: the `TextModel` and `ToolChatModel` ports, the audited call that writes one neutral event per model call, recording and replay, and the conformance cases an adapter must pass in `./testing`.
