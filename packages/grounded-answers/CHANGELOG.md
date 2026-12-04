# Changelog

## Unreleased

### Added

- `HostCoveragePhrases.notRetrievedOmitted`: an explicit opt-in for a source read whose `notRetrieved` count is zero and `lowerBound` or `estimated` and whose line renders no phrase for it. It adds no count and no phrase and keeps the host's label; `CheckedText.omittedRemainders` holds the keys of the reads that use it. The opt-in anywhere else is refused with the new adapter problem `unexpected-omission`.
- `HostEvidence.applicationReads` and the type `HostApplicationRead`: lines that are no source read, with the elements they listed and no coverage.

## 0.1.1 - 2026-12-03

### Changed

- `checkedTextOf` accepts a present value of an ordered class that was sent but does not read in its class (an invalid number or date), and an unmasked sent value whose text agrees with it. The entry keeps its key and data class and has no order, so a ranking, range or comparison that rests on its order is never verified by it, as for a missing value; masked values stay out of every comparison. A sent value and a ranked value that differ in any other way are still refused as `conflicting-property`. `unreadable-ordered-value` is no longer returned and stays in `AdapterProblem`.

## 0.1.0 - 2026-12-03

### Added

- The bounded check runner: `createCheckRunner`, `createInlineCheckRunner`, `DEFAULT_OFFLOAD_THRESHOLD_MS` and the types `CheckRunner`, `CheckRunnerOptions`, `CheckOutcome`, `HeavyCheck` and `CheckModule`. A check runs in place until it measures slow, then in a worker thread within a time limit, a cap on workers and a cancellation signal; a failed, late or cancelled worker gives a refusal, never a value.
- `JUDGE_MODULE`, the module a worker loads to run the answer check.

### Changed

- The answer check reads every number a sentence states: digits of any script, a figure with a scale word after it, numbers in words with their scales, and `none` in four closed forms; a ranking or a range whose figure it cannot read is removed. The phrase of an inexact count covers its value only where the value is written inside it, by position. The forms `a half million`, `a quarter million`, `a couple of hundred`, `a score` and `nil` are read, a ranking reads a scale after a figure and is removed when a figure in words stands before it, a range with one end in words is read at both ends, and a bare value of an inexact count in double quotes is judged like an unquoted one. The limits that remain are listed in the README.
