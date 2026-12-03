# @neburyx-kit/evals

Evaluation primitives for any host: a test-set format, scorers for answers, refusals and ranked results, and the comparison of two runs. The package is pure data in, data out: it opens no
connection, reads no file or environment variable in production code and calls no model. The host reads its files, runs the system under test and hands the observations in.
Runtime dependencies: `@neburyx-kit/contracts` and `zod`. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## The test-set format

A test set is two JSON documents, kept apart so that the system under test is never shown what it should answer.

- **Inputs** (`schemas/eval-inputs.schema.json`): `formatVersion` (1), a `setId` and `cases`, each with an `id` and an `input` object.
- **Labels** (`schemas/eval-labels.schema.json`): `formatVersion` (1), the same `setId` and `labels`, each with a `caseId`, an `expect` expectation, and optionally a `group` (cases of one group
  are not independent of each other) and `slices` (names the host reports results by).

An expectation has one of three kinds:

| Kind | Fields | Meaning |
|---|---|---|
| `value` | `value` (any JSON value) | The system's answer equals the value |
| `refusal` | `causes` (optional, non-empty list of causes) | The system declined, with one of the causes when they are given |
| `ranking` | `k` (a whole number of at least 1) and `relevant` (a list of ids, possibly empty) | The first `k` places of an ordered list are judged against the relevant ids |

Ids match `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`. A document holds at most 100000 cases. The schemas are the source; the Zod bindings are held equal to them, and the rules a schema cannot
state (a repeated case id, a repeated relevant id, a repeated or empty slice name) are semantic functions that return a code and a path, never the value.

```ts
import { checkEvalLabels, parseEvalLabels } from '@neburyx-kit/evals';

const parsed = parseEvalLabels(JSON.parse(text));
if (parsed.ok) console.log(checkEvalLabels(parsed.value)); // [{ code, path }]
```

## Keeping labels out of inputs

`checkEvalPair(inputs, labels)` checks that the two documents belong together and that no input was given its answer. It returns issues, each a code and a path (and the `caseId` for `label-without-case` and `case-without-label`), never a value:
`set-mismatch` (different set ids), `label-without-case`, `case-without-label`, and `label-in-input`. The last is returned for an input that holds, at any depth, an object key among the
reserved words (compared case-insensitively), and for an input that holds, as a whole subtree, its own label's `value` (when that is a non-empty object, a non-empty array or text of at
least 8 characters) or its own `relevant` list (when non-empty; compared as a set). The check is structural and by whole value: text that merely contains a label inside a longer string, a
short expected value such as a number or a flag, and a reserved word used as a key in the labels document are not issues. It cannot tell that an input paraphrases its answer; the host
reviews what it shows the system.

`setHash(parts)` names a set: the SHA-256, in lower-case hex, of the UTF-8 bytes of the parts sorted by code unit and joined by a newline. The host chooses the parts (for example one line
per case) and records the hash with every run.

## Scoring

`scoreCase(label, observation, options?)` scores one case. An observation is one of `{ status: 'answered', value }`, `{ status: 'refused', cause }`, `{ status: 'failed', cause }` and
`{ status: 'ranked', items }`, or none. The result is a `CaseScore`: the case id, the kind, the label's `group` and `slices`, the observed status, a verdict (`right` or `miss`; none for a
ranking case) and the cause of a miss.

- A `value` expectation is right when the answer equals the value: object keys in any order, no trimming, no case folding, no number coercion. Otherwise the miss is `wrong-value`.
- A `refusal` expectation is right when the system refused (with one of `causes` when they are given). A refusal with another cause, a failure or an answer is a miss whose cause is the
  observed cause (`answered` for an answer).
- A refusal or failure observed for a `value` expectation is a miss with the observed cause. An observation of the wrong kind (a `ranked` one for a `value` or `refusal`, an `answered` one
  for a `ranking`) is the miss `wrong-kind`. No observation is the miss `no-reply`.
- A host `compare(expectation, observation)` replaces the built-in comparison for answered and refused observations of `value` and `refusal` expectations; it returns `undefined` for right or
  the cause of the miss. This is how a host keeps its own causes.
- An answer or ranked item that is not a JSON value, an empty cause, or a comparator that throws or returns an empty string is refused: the function throws an `EvalError` whose `code` is
  `not-json`, `bad-observation` or `bad-comparator`. A message never holds a value.

`summarizeChecks(scores)` returns, for the kinds `value`, `refusal` and `ranking` in that order, the cases, the right and missed counts (not for `ranking`), the `no-reply` count and each
cause with its count (causes sorted by code unit); it also returns, for the refusal expectations, the total and the right count for each distinct list of accepted causes.
`missBudget(total, percent)` is `floor(total × percent / 100)` in whole numbers; the percent is a whole number from 0 to 100, and the total is a whole number from 0 to `floor(Number.MAX_SAFE_INTEGER / 100)`; anything else throws `bad-budget`.

### Ranked results

`scoreRanking(items, relevant, { k, matches?, caseId? })` judges an ordered list against the relevant ids. Only the first `k` items count. An item that matches a relevant id not yet found
finds it (the first such id) and is a true positive; every other counted item is a false positive. Without `matches`, an item matches an id only when it is that same string (the number `1`
does not match `'1'`). A host `matches(item, relevantId, caseId)` replaces that, so a host can match a set of members against a group; the items may be any JSON values. The result holds
`counted`, `truePositives`, `falsePositives`, `relevantTotal`, `found` (the ids, in the order found) and the `Ratio` figures `precision` and `recall`. `scoreRanking` throws `bad-k` for a `k` that is not a whole number of at least 1, `duplicate-relevant-id` for a repeated relevant id, `not-json` for an item that is not JSON, and `bad-options` when `matches` is given without `caseId`. A list shorter than `k` counts only what
it holds; an item beyond `k` changes nothing. `summarizeRanking(scores)` sums the counted items, true positives, relevant ids and found ids over the ranking cases and returns the micro
`precision` and `recall` (sum over sum).

A `Ratio` is a whole numerator over a whole denominator that is not negative. A denominator of 0 means the rate is undefined: `ratioToNumber` returns `undefined`, never 0 and never 1. `ratioOf` throws `bad-ratio` for a numerator or denominator that is not a safe whole number, or a negative denominator.

## Slices

`bySlice(scores)` groups case scores by slice name, in sorted order; a case in two slices is in both and a case with no slice is in none. `sliceStatus(scores, { minCases, minGroups, counts? })`
labels one slice's figures: `cases` and `groups` (distinct group ids among the counted cases), `casesWithoutGroup`, `judged` (false, with the reason `too-few-cases`, when the cases are fewer
than `minCases`) and `indicative` (true, with the reason `too-few-groups`, when the groups are fewer than `minGroups`); a threshold that is met exactly counts as met. `counts` lets a host count
only some cases, for example positives and negatives separately. A threshold that is not a whole number of at least 1 throws an `EvalError` with the code `bad-threshold`. The host shows the
labels with the figures: a thin slice is never presented as a measurement.

## Intervals over groups

Two cases of one group are not two independent results, so an interval resamples groups. `groupedBootstrap(tallies, { seed, resamples, lowPermille?, highPermille? })` takes one tally per
group (a group id and a whole numerator and denominator, none negative) and returns the rate over all groups (`estimate`) and its `low` and `high` values as reduced exact `Ratio`s. The caller sets
the `seed` and the number of `resamples` (1 to 1000000). The groups are sorted by id; one generator is seeded once and draws, for each resample in turn, as many group indexes as there are groups;
each resample's rate is the sum of numerators over the sum of denominators of the drawn groups, as an exact fraction; the resamples are sorted and the low and high values are read by nearest rank
(`ceil(resamples × permille / 1000) − 1`; 25 and 975 by default, so a 95% interval). A group with a zero denominator is left out and listed in `excluded`. The generator is a Mersenne Twister
seeded and drawn as CPython's `random.Random(seed).randrange(n)` is, so a result can be checked against another implementation of the same method; `mersenneRandom(seed).below(n)` exposes it
(`n` from 1 to 4294967295). Refusals are `EvalError`s with the codes `no-groups`, `bad-resamples`, `bad-tally`, `duplicate-group`, `too-large`, `bad-permille`, `bad-seed` and `bad-draw`.

`tallyByGroup(scores, metric)` builds the tallies from case scores for the metric `right` (a value or refusal case: 1 or 0 over 1), `recall` (found over relevant) or `precision` (true positives
over counted). A case the metric does not apply to, or a case with no group and a zero denominator (a negative case, for recall), is skipped and counted in `skipped`; a case with no group and a
positive denominator throws `case-without-group` and names the case in `detail`.

## Comparing two runs

`compareRuns(first, second, { metric, seed, resamples, slice?, minCases?, minGroups? })` compares two runs of one set. A run is a set id, an optional set hash, a run id and case scores. The cases are
paired by id, never by position. The result holds each run's rate for the metric, the difference (first minus second) as a reduced exact `Ratio`, the counts of cases (for `right`: both right, only
the first, only the second, neither; for `recall` and `precision`: which run was higher, or tied), the `skipped` count, and an `interval` of the difference: one draw of groups serves both runs, each drawn
group brings all its cases, the difference of the two rates is taken in each resample (exactly, whatever the denominators), and the low and high values are read by nearest rank. `aboveZero` is true only
when the low value is above 0. With a `slice`, only its cases are compared, and with `minCases` and `minGroups` the slice's status is returned.

It throws an `EvalError` for runs that cannot be compared: `set-mismatch` (other set ids, other hashes, or a hash on one run only), `case-mismatch` (its `detail` names the first id missing from each run, `missing in first: …; missing in second: …`, or a repeated id, `repeated: …`), `group-mismatch`, `slice-mismatch`, `no-cases`,
`case-without-group`, `undefined-metric` (a run has no denominator for the metric) and `undefined-resample` (a drawn set of groups has no denominator in a run; `detail` is the resample number).

## The contract suite

`runEvalContractSuite()` from `@neburyx-kit/evals/testing` checks the shipped schemas, bindings and fixtures and returns a list of problems (empty when all hold). A fork that adds a
document shape gives its own `folder` and `shapes`.

## Testing entry

`@neburyx-kit/evals/testing` holds what a fork needs to keep its own test-set schemas honest.

| Export | What it is for |
|---|---|
| `EVAL_SCHEMAS_FOLDER` | The folder of the shipped test-set schemas and their fixtures |
| `EVAL_SHAPES` | The bindings of the test-set documents, by the name of their schema file |
| `HarnessOptions` | The folder and shapes the contract suite runs on |
| `HarnessProblem` | One problem the contract suite reports: the shape and a message that never holds a fixture value |
| `runEvalContractSuite` | Runs the contract suite on the shipped schemas, or on a folder and shapes the caller gives, and returns the problems |

## Exports

| Export | What it is for |
|---|---|
| `EVAL_FORMAT_VERSION` | The version of the test-set documents, 1 |
| `EXPECTATION_KINDS` | The three expectation kinds: `value`, `refusal`, `ranking` |
| `ID_PATTERN` | The pattern every case id, set id and relevant id matches |
| `MAX_CASES` | The most cases one document may hold, 100000 |
| `evalInputsSchema` | The Zod binding of the inputs document |
| `evalLabelsSchema` | The Zod binding of the labels document |
| `expectationSchema` | The Zod binding of one expectation |
| `parseEvalInputs` | Parses an inputs document; returns the value or the paths and codes of what failed |
| `parseEvalLabels` | Parses a labels document; returns the value or the paths and codes of what failed |
| `checkEvalInputs` | The semantic rules of an inputs document: a repeated case id |
| `checkEvalLabels` | The semantic rules of a labels document: a repeated case id, relevant id or slice name, and an empty slice name |
| `RESERVED_LABEL_WORDS` | The object keys an input may not hold, compared case-insensitively |
| `MIN_LEAK_TEXT_LENGTH` | The shortest text, 8 characters, that counts as a label found whole inside an input |
| `PairIssue` | An issue of the pair check: a code, a path and, for an unmatched case, its `caseId` |
| `checkEvalPair` | Checks that inputs and labels belong together and that no label is inside an input |
| `setHash` | The stable SHA-256 of a set from its parts, in any order |
| `EvalError` | Thrown for input the scorers refuse; carries a stable `code` and never a value |
| `ratioOf` | Makes a `Ratio` from two whole numbers; refuses anything else |
| `ratioToNumber` | The quotient of a `Ratio`, or `undefined` when its denominator is 0 |
| `scoreRanking` | Judges an ordered list against relevant ids at a cut-off `k` |
| `summarizeRanking` | Sums ranking scores and returns the micro precision and recall |
| `missBudget` | The most misses a set may have for a percent, in whole numbers |
| `scoreCase` | Scores one case against its label and an observation |
| `summarizeChecks` | Counts right, missed and `no-reply` cases and each cause by kind, and refusals by accepted causes |
| `Ratio` | A rate as a whole numerator over a whole denominator; denominator 0 is undefined |
| `Matcher` | The host function that says whether an item finds a relevant id |
| `RankingOptions` | The cut-off, the optional matcher and the case id of a ranking |
| `RankingScore` | The counts, the found ids and the ratios of one ranking |
| `RankingSummary` | The sums and micro ratios over ranking cases |
| `CaseScore` | The score of one case |
| `ChecksSummary` | The result of `summarizeChecks` |
| `Comparator` | The host function that replaces the built-in comparison |
| `KindSummary` | The counts of one kind in a `ChecksSummary` |
| `Observation` | What the system under test did for a case |
| `ObservedStatus` | The status of an observation, or `none` |
| `RefusalGroupSummary` | The total and right count of refusals that accept the same causes |
| `ScoreOptions` | The comparator and the matcher given to `scoreCase` |
| `bySlice` | Groups case scores by slice name |
| `sliceStatus` | Labels a slice "not judged" when it has too few cases and "indicative" when it has too few groups |
| `Sliced` | What a score needs to be sliced: its group and slices |
| `SliceStatus` | The counts and labels of one slice |
| `SliceThresholds` | The thresholds and the optional case filter of `sliceStatus` |
| `mersenneRandom` | A seeded generator whose draws equal CPython's `random.Random(seed).randrange(n)` |
| `groupedBootstrap` | A bootstrap interval of a rate over groups, with the seed and resamples the caller sets |
| `pairedBootstrap` | The same for the difference of two rates over the same groups |
| `tallyByGroup` | Builds one tally per group from case scores for a metric |
| `compareRuns` | Compares two runs of one set on a metric, with the exact difference and its paired interval |
| `DEFAULT_LOW_PERMILLE` | The default low end of an interval, 25 |
| `DEFAULT_HIGH_PERMILLE` | The default high end of an interval, 975 |
| `MAX_RESAMPLES` | The most resamples a bootstrap accepts, 1000000 |
| `Random` | A seeded generator with `below(n)` |
| `BootstrapOptions` | The seed, the resamples and the optional permille ends of an interval |
| `GroupTally` | A group id with a whole numerator and denominator |
| `GroupTallies` | The tallies of `tallyByGroup` and the number of cases skipped |
| `Interval` | The estimate, the low and high ratios and the counts of a bootstrap |
| `Metric` | One of `right`, `recall` and `precision` |
| `Pair` | A whole numerator and denominator |
| `PairedGroup` | A group id with a pair for each run |
| `PairedInterval` | An interval of a difference, with `aboveZero` |
| `CaseOutcomes` | The case counts of a comparison |
| `CompareOptions` | The metric, the seed, the resamples and the optional slice of a comparison |
| `Comparison` | The result of `compareRuns` |
| `ScoredRun` | A run: a set id, an optional set hash, a run id and case scores |
| `EvalInputs` | A parsed inputs document |
| `EvalInputCase` | One case of an inputs document |
| `EvalLabels` | A parsed labels document |
| `CaseLabel` | One label of a labels document |
| `Expectation` | One expectation |
| `ExpectationKind` | One of the three kinds |
