# Changelog

## Unreleased

## 0.3.0 - 2026-12-06

### Added

- `checkedTextOf(evidence, options)` and the type `CheckedTextOptions`: the rules a host opts in to, each off when left out, so that a host that passes no options is judged as before. A host that copies the `CheckedText` field by field must copy `lineCounts`, `scopeWords`, `readParts` and `comparisons`, or the rules stop without an error.
- The rule of scope, on with `options.scopeWords` (type `ScopeWords`, with `DEFAULT_SCOPE_WORDS` to start from): `CheckedText.lineCounts` (type `LineCount`) holds the labelled counts of each line and `CheckedText.scopeWords` the words. A figure that the cited lines hold labelled counts of, none of the scope `source-total`, is removed with the reason `count` when the sentence holds a phrase of the whole source (`in total`, `the source holds`, `overall`…) and also when it states none of the phrases of the counts' scope (`in the input`, `in the read`…): a count is stated only within its scope, with its label. Words of scope that are not lists of text are refused with the new adapter problem `invalid-scope-words`.
- The rule of comparison, on with `options.comparisons: true` (`CheckedText.comparisons`): a comparison of two values (`higher`, `lower`, `later`, `earlier` and the like followed by `than` or `compared with`, `exceeds`, `beats`, `trails`, `above`, `ahead of`, `below`, `behind`; a preposition with no property named states a position and is left alone), between lists of elements or with a figure, is kept only when every value was sent as a shown value of one ordered class and the order holds strictly. A property with no values sent, a masked value, a count, an uncited element, a negated comparison and a tie are removed with the reason `comparison`.
- `HostRead.parts`, `HostApplicationRead.parts`, `CheckedText.readParts` and the type `ReadPart`: the parts of what a read or an analysis examined, each `full`, `partial` or `none`. A part with an empty name, a repeated name or another extent is refused with the new adapter problem `invalid-part`.

### Changed

- Behaviour change, only for a line the host gives parts for: a sentence of absence that cites it is kept only when it names a part that every cited line giving that name examined in full. An absence in a part that was not run, stopped or examined in part, and one that names no part (`nothing was found`), are removed with the reason `citation`; a clause that names no part is read as of the part named in the clause just before it (`spread: none`). Lines with no parts are judged as before.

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
