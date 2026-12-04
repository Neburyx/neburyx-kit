# Changelog

## Unreleased

## 0.2.1 - 2026-12-04

### Changed

- Names `@neburyx-kit/contracts` 0.2.0, where 0.2.0 of this package named 0.1.0. No code changed.

## 0.2.0 - 2026-12-03

### Added

- `HostCoveragePhrases.notRetrievedOmitted`: an explicit opt-in for a source read whose `notRetrieved` count is zero and `lowerBound` or `estimated` and whose line renders no phrase for it. It adds no count and no phrase and keeps the host's label; `CheckedText.omittedRemainders` holds the keys of the reads that use it. The opt-in anywhere else is refused with the new adapter problem `unexpected-omission`.
- `HostEvidence.applicationReads` and the type `HostApplicationRead`: lines that are no source read, with the elements they listed and no coverage.
- `CheckedText.remainders` and the type `Remainder`: the quality, value, scope and omission of the remainder of each source read and coverage line, filled by `checkedTextOf`.

### Changed

- Behaviour change: a sentence that says what remains (`nothing remains`, `5 remain`, `at least 40 remain`, `at most 3 remain`, `about 40 remain`, and the other closed forms listed in the README) is kept only when the remainder of the source reads and coverage lines it cites backs it, and is otherwise removed with the reason `count`. Statements that the remainder supports are kept where they were removed before (`at least 40` or `more than 39` beside a lower bound of 40, `about 40` beside an estimate of 40, `at most 50` beside an exact remainder of 5, `zero remain` beside an exact zero), and statements that it does not support are removed where they were kept before (an absence, a number or an upper bound beside a lower bound, an estimate or an unknown remainder, or beside a different exact value). The rule runs when the checked text has `remainders`; a checked text built directly is judged as before.

## 0.1.1 - 2026-12-03

### Changed

- `checkedTextOf` accepts a present value of an ordered class that was sent but does not read in its class (an invalid number or date), and an unmasked sent value whose text agrees with it. The entry keeps its key and data class and has no order, so a ranking, range or comparison that rests on its order is never verified by it, as for a missing value; masked values stay out of every comparison. A sent value and a ranked value that differ in any other way are still refused as `conflicting-property`. `unreadable-ordered-value` is no longer returned and stays in `AdapterProblem`.

## 0.1.0 - 2026-12-03

### Added

- The bounded check runner: `createCheckRunner`, `createInlineCheckRunner`, `DEFAULT_OFFLOAD_THRESHOLD_MS` and the types `CheckRunner`, `CheckRunnerOptions`, `CheckOutcome`, `HeavyCheck` and `CheckModule`. A check runs in place until it measures slow, then in a worker thread within a time limit, a cap on workers and a cancellation signal; a failed, late or cancelled worker gives a refusal, never a value.
- `JUDGE_MODULE`, the module a worker loads to run the answer check.

### Changed

- The answer check reads every number a sentence states: digits of any script, a figure with a scale word after it, numbers in words with their scales, and `none` in four closed forms; a ranking or a range whose figure it cannot read is removed. The phrase of an inexact count covers its value only where the value is written inside it, by position. The forms `a half million`, `a quarter million`, `a couple of hundred`, `a score` and `nil` are read, a ranking reads a scale after a figure and is removed when a figure in words stands before it, a range with one end in words is read at both ends, and a bare value of an inexact count in double quotes is judged like an unquoted one. The limits that remain are listed in the README.
