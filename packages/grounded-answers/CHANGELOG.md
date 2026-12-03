# Changelog

## Unreleased

## 0.1.0 - 2026-12-03

### Added

- The bounded check runner: `createCheckRunner`, `createInlineCheckRunner`, `DEFAULT_OFFLOAD_THRESHOLD_MS` and the types `CheckRunner`, `CheckRunnerOptions`, `CheckOutcome`, `HeavyCheck` and `CheckModule`. A check runs in place until it measures slow, then in a worker thread within a time limit, a cap on workers and a cancellation signal; a failed, late or cancelled worker gives a refusal, never a value.
- `JUDGE_MODULE`, the module a worker loads to run the answer check.

### Changed

- The answer check reads every number a sentence states: digits of any script, a figure with a scale word after it, numbers in words with their scales, and `none` in four closed forms; a ranking or a range whose figure it cannot read is removed. The phrase of an inexact count covers its value only where the value is written inside it, by position. The forms `a half million`, `a quarter million`, `a couple of hundred`, `a score` and `nil` are read, a ranking reads a scale after a figure and is removed when a figure in words stands before it, a range with one end in words is read at both ends, and a bare value of an inexact count in double quotes is judged like an unquoted one. The limits that remain are listed in the README.
