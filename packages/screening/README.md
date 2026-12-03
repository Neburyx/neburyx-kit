# @neburyx-kit/screening

Matching of names and identifiers against lists a host loaded: normalization, exact matching, and for each match a score, the reasons for it and the list's provenance and version. The package is pure data
in, data out: it opens no connection, reads no file or environment variable and calls no model. The host loads its lists, checks them with `parseScreeningList` and `checkScreeningList`, and hands them in.
Runtime dependencies: `@neburyx-kit/contracts` (count labels) and `zod`. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## Lists

A list is `listId`, `version`, `provenance` (`source` text, optional `publishedAt` as `YYYY-MM-DD`) and `entries`, each with an `entryId`, one to 20 `names`, up to 20 `identifiers` (a `kind` and a `value`) and an optional
`category`. A list holds at most 100000 entries; a name, identifier value or source is at most 256 characters and every other text at most 128. `parseScreeningList` returns the list or issues, each a code and a path
(never a value): `invalid-shape`, `too-many-entries`, `too-many-values` and `value-too-long`. A list over a limit is refused, never truncated. `checkScreeningList` states what a shape cannot: `duplicate-entry` and
`empty-normalized-value`.

## Normalization

`normalizeName(text)` returns the words of a name: Unicode compatibility forms and accents folded, case folded, and every run of characters that are not letters or digits a separator. `normalizeIdentifier(text)`
applies the same folding and keeps only letters and digits. Both are pure and total. They hold no state of a list or a matcher, so another package can reuse them; `NORMALIZATION_VERSION` changes when a rule does.

## Matching

A matcher is a pure comparison of two normalized strings (`id`, `version`, `kind` of `name` or `identifier`, and `compare`). It returns nothing, or a score from 0 to 1 and at least one reason. `exact` scores 1 when the
normalized values are the same. Two more matchers are shipped for names: `token-set` finds the same words in another order (score 0.95, reason `token-order`), and `edit-distance` finds names a Levenshtein
distance `d` of 1 or 2 apart over the whole normalized name (score `1 - d / the longer length`, reason `edit-distance` with `d`; nothing for 0 or for more than 2). The distance is computed in a band of 2 on each
side of the diagonal, so one pair costs at most 5 × the longer length. A match needs a score of at least `threshold` (default 0.85), compared after the score is rounded to 3 decimals; a pair under it is not
reported. The explanation is built from the reason codes and their values only, for example `same words in another order` or `differs by 2 characters`. `screen(lists, query, options)` compares each query name with each name of each entry and each query identifier with each identifier of the same `kind`, keeps the best match of an
entry for each query term, and returns the matches in order of score, then `listId`, then `entryId`. Every match carries the list's `listId`, `version` and `provenance`, the entry, the term and the value that matched, the
matcher, the score, the reasons and an explanation built from the reasons only. `matched` is the number of matches as a count label.

## Bounds

`screen` returns `{ ok: true, value }` or `{ ok: false, code }`, and a refusal compares nothing. A query needs at least one name or identifier (`no-terms`), at most 10 names and 10 identifiers
(`too-many-terms`), each term at most 256 characters (`term-too-long`) and at least one letter or digit (`empty-term`: a term that normalizes to nothing is refused, never counted as compared). `threshold` is 0 to 1 (`threshold-out-of-range`), `limit` a whole number from 1 to 100, default 20 (`limit-out-of-range`), and
`maxComparisons` a whole number from 1 to 50,000,000, default 1,000,000 (`budget-out-of-range`). One comparison is one matcher call on one query term and one entry value. Lists are scanned in the order given,
entries in list order, and for each entry the query names against its names and then the query identifiers against its identifiers, so a stopped run is the same on every run. `matches` holds at most `limit`
matches. `matched` is `exact` when every comparison was made, and the matches past the limit are in it; when the budget stopped the run it is `lowerBound`, `complete` is false and `stoppedIn` names the list
being scanned. `scanned` is the number of matcher calls made. The defaults and ceilings are decisions of this package.

## Testing entry

`@neburyx-kit/screening/testing` holds what a fork or a host uses to test against the package. It is not part of the production build.

`generateScreeningSet({ seed, entries, cases })` builds a list of up to 100000 entries and up to 200 queries with their known answers. Names are two words built only from tables of invented syllables, each entry has
one serial number, and the same seed gives the same set. A case is one of six kinds: an exact name written differently, the same words reordered, a name one edit away, an exact identifier, a name that is
nowhere on the list, and an identifier that is nowhere on the list. Each case stores the threshold to use and the matches `screen` must return, worked out by a plain reference computation that does not use the
package's matchers.

`matcherContractFailures(matcher, cases?)` is the contract suite for a matcher a fork adds. It lists `invalid-matcher` (an empty `id` or `version`, or a `kind` that is not `name` or `identifier`) and, on the
probe pairs in `MATCHER_PROBES` (empty text, equal and unequal text, 256 characters), `threw`, `score-out-of-range`, `reasons-missing` and `not-deterministic`, each with the index of the probe. Owner cases state
`match` or `no-match` for a pair of normalized strings, and a pair the matcher answers the other way is listed as `case-disagrees` with the index of the case.

| Export | What it is |
|---|---|
| `GENERATOR_MAX_CASES` | The most cases the generator makes: 200 |
| `GENERATOR_MAX_ENTRIES` | The most entries the generator makes: 100000 |
| `MATCHER_PROBES` | The pairs of normalized strings every matcher is probed with |
| `generateScreeningSet` | Builds a list of invented names and queries with their known answers, from a seed |
| `matcherContractFailures` | Lists how a matcher fails its contract, with the owner's cases |
| `GenerateOptions` | The type of the generator's options: seed, entries and cases |
| `GeneratedCase` | The type of one query with its threshold and its stored answers |
| `GeneratedMatch` | The type of one stored answer: entry, matcher, score, reasons and explanation |
| `GeneratedSet` | The type of a generated set: the seed, the list and the cases |
| `MatcherCase` | The type of an owner case: a pair and `match` or `no-match` |
| `MatcherFailure` | The type of a failure: a code and an index |
| `MatcherFailureCode` | The type of the failure codes of the matcher suite |

## Exports

| Export | What it is |
|---|---|
| `BoundedDistance` | The type of the result of `boundedDistance`: a distance or none, and the cells computed |
| `DEFAULT_THRESHOLD` | The score a match needs when no threshold is given: 0.85 |
| `EDIT_DISTANCE_REASON` | The reason code of a match by edit distance |
| `MAX_DISTANCE` | The largest edit distance the `edit-distance` matcher reports: 2 |
| `TOKEN_ORDER_REASON` | The reason code of a match of the same words in another order |
| `TOKEN_ORDER_SCORE` | The score of a match of the same words in another order: 0.95 |
| `boundedDistance` | The Levenshtein distance of two strings within a band, or no distance when it is over the bound |
| `editDistanceMatcher` | The matcher for names one or two edits apart |
| `tokenSetMatcher` | The matcher for names with the same words in another order |
| `DEFAULT_LIMIT` | The most matches returned when no limit is given: 20 |
| `DEFAULT_MAX_COMPARISONS` | The comparison budget when none is given: 1,000,000 |
| `MAX_COMPARISONS_CEILING` | The largest comparison budget a caller may set: 50,000,000 |
| `MAX_LIMIT` | The largest limit a caller may set: 100 |
| `MAX_QUERY_TERMS` | The most names, and the most identifiers, in one query: 10 |
| `ScreenOutcome` | The type of what `screen` returns: the result, or a refusal code |
| `ScreenRefusalCode` | The type of the codes with which `screen` refuses a query or an option |
| `DEFAULT_MATCHERS` | The matchers `screen` uses when none are given |
| `EXACT_REASON` | The reason code of an exact match |
| `MAX_ENTRIES` | The most entries a list may hold: 100000 |
| `MAX_LABEL_LENGTH` | The most characters in a list ID, version, entry ID, identifier kind or category: 128 |
| `MAX_VALUES_PER_ENTRY` | The most names, and the most identifiers, an entry may hold: 20 |
| `MAX_VALUE_LENGTH` | The most characters in a name, identifier value or provenance source: 256 |
| `NORMALIZATION_VERSION` | The version of the folding rules of both normalizers |
| `checkScreeningList` | Lists the rules a shape cannot state: a repeated entry ID and a value that normalizes to nothing |
| `exactIdentifierMatcher` | The exact matcher for identifiers |
| `exactNameMatcher` | The exact matcher for names |
| `normalizeIdentifier` | An identifier folded and reduced to letters and digits |
| `normalizeName` | The words of a name, folded |
| `parseScreeningList` | Reads a list and refuses one over a limit, with a code and a path |
| `screen` | Screens a query against lists and returns the matches with their evidence and a labelled count, or a refusal code |
| `screeningListSchema` | The Zod binding of a list |
| `ListEntry` | The type of one entry of a list |
| `ListIdentifier` | The type of an identifier of an entry |
| `ListIssue` | The type of a refusal: a code and a path |
| `MatchReason` | The type of a reason: a code and an optional detail |
| `Matcher` | The type of a matcher |
| `MatcherKind` | The type of a matcher's kind: `name` or `identifier` |
| `MatcherResult` | The type of a matcher's result: a score and its reasons |
| `ParsedList` | The type of the result of `parseScreeningList` |
| `QueryIdentifier` | The type of an identifier in a query |
| `ScreenMatch` | The type of one match with its evidence |
| `ScreenOptions` | The type of the options of `screen` |
| `ScreenResult` | The type of the result of `screen` |
| `ScreeningList` | The type of a list |
| `ScreeningQuery` | The type of a query: names and identifiers |
