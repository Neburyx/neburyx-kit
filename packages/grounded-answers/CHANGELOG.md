# Changelog

## Unreleased

### Added

- The bounded check runner: `createCheckRunner`, `createInlineCheckRunner`, `DEFAULT_OFFLOAD_THRESHOLD_MS` and the types `CheckRunner`, `CheckRunnerOptions`, `CheckOutcome`, `HeavyCheck` and `CheckModule`. A check runs in place until it measures slow, then in a worker thread within a time limit, a cap on workers and a cancellation signal; a failed, late or cancelled worker gives a refusal, never a value.
- `JUDGE_MODULE`, the module a worker loads to run the answer check.
