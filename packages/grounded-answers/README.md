# @neburyx-kit/grounded-answers

The answer check engine. It judges the sentences of an answer against the text the answer was written from and removes every sentence that does not hold: a sentence that cites no line, cites a
line that was not sent, writes a number or a name the cited lines do not hold, states a verdict, or makes a statement (a ranking, a comparison, an absence, a total) the cited lines do not back.
Every kept sentence is cited, and the numbers it states are held to the cited lines within the limits listed under "What the engine does not do". The package opens no connection and reads no file or environment variable of its own; the check is pure data in, data out, and its
input and result survive a structured clone, so it runs in a worker thread, bounded and terminable, through the check runner (see "Running the check off the main thread").

Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## Judging

```ts
import { judgeSentences } from '@neburyx-kit/grounded-answers';

const judged = judgeSentences(sentences, checkedText, { statementChecks: [] });
// judged.kept, judged.rejected ([{ text, reason }]), judged.removed, judged.keysStripped, judged.keysRemoved, judged.verdictFound
```

Checks run in a fixed order, and the first that fails decides the reason: the length of the sentence, a verdict, a key written in the text, the citations, the numbers (reason `count` or `number`),
the comparison chain (ranking, range, gap, differ, same, share; support for absence, all-of-a-set, read descriptions and possessives fails as `citation`), the names, and last whether the sentence
rests on what is left of a sentence that was removed (it then takes that sentence's reason). A sentence longer than 4000 characters is removed unread.

## Exports

| Export | What it is for |
|---|---|
| `judgeSentences` | Judges sentences against a `CheckedText`; returns what was kept, what was removed and why |
| `JudgeOptions` | The options of `judgeSentences`: `tableRows` (a number must be on a cited line, words for numbers are not read) and `statementChecks` |
| `removalNoteOf` | Writes the fixed note a model is told about removed sentences: the sentence as written and the fixed words of its reason |
| `judgeInput` | The judgement as one-argument function, for a worker thread |
| `parseJudged` | Reads the result a worker sent back; undefined for anything that is not the result of a judgement |
| `JudgeInput` | The single argument of `judgeInput` |
| `createCheckRunner` | Makes a runner that runs a check in place until it measures slow, then in a worker thread, within a time limit and a cap on workers |
| `createInlineCheckRunner` | Makes a runner that runs every check in place and never starts a worker thread, for tests |
| `DEFAULT_OFFLOAD_THRESHOLD_MS` | The measured time over which a check moves to a worker thread: 50 ms |
| `CheckRunner` | A runner: `run(check, input, { timeoutMs, signal })` gives a `CheckOutcome` |
| `CheckRunnerOptions` | The options of `createCheckRunner`: `thresholdMs`, `maxWorkers`, `clock` and `workerUrl` |
| `CheckOutcome` | `{ status: 'done', value }` or `{ status: 'refused', reason }` with reason `worker-failed`, `timeout` or `cancelled` |
| `HeavyCheck` | A check the runner can run: its name, its function in place, its module for a worker and how to read the worker's answer |
| `CheckModule` | The URL of the module a worker loads, and the name of the function it calls |
| `JUDGE_MODULE` | The `CheckModule` of the answer check: the module that holds `judgeInput` |
| `VERDICT` | The pattern of the words that state a conclusion about guilt, intent or an offence |
| `descriptionHoldsVerdict` | Whether an operator's description of a type holds a word of the verdict list or an undenied conclusion, the type's own names excepted |
| `decimalKey` | Reads a finite number or decimal text as an exact canonical decimal key, or undefined |
| `temporalKey` | Reads a `date`, `dateTime` or `localDateTime` text as an ordered key, or undefined for a value that is not valid in its class |
| `REMOVAL_REASONS` | The ten reasons a sentence is removed for |
| `CheckedText` | What the checks read of the text that was sent |
| `EntityEnd` | An entity an element is or joins: its type and its stable id |
| `Judged` | The result of a judgement |
| `RankedProperty` | A property of an element a ranking may rest on |
| `Remainder` | The quality, value, scope and omission of the remainder of one read or coverage line |
| `LineCount` | One labelled count of a line: its quality, its value and the scope it was counted over |
| `ReadPart` | One part of what a read or an analysis examined, with whether it was examined in full, in part or not at all |
| `RejectedSentence` | A removed sentence as submitted, with its reason |
| `RemovalReason` | One of the ten reasons |
| `Sentence` | A sentence and the keys it cites |
| `StatementCheck` | A check a host adds: a name, one of the ten reasons and a function that refuses a sentence |
| `StatementCheckError` | Thrown for a check that is not acceptable or that threw; names the check |
| `StatementCheckFault` | What was wrong with a check |
| `StatementCheckCase` | A case of a check: a sentence, a `CheckedText` and the expected verdict |
| `StatementCheckCaseError` | Thrown when a case is not met; names the case |
| `lengthLimitCheck` | The sample check: refuses a sentence longer than a length the host sets |
| `runStatementCheckCases` | Runs a check's own cases and fails at the first that is not met |
| `runStatementCheckContract` | Runs the contract cases the package ships against any check |
| `checkedTextOf` | Builds a `CheckedText` from typed host evidence and the contract records, with the rules the options turn on, or returns a failure |
| `CheckedTextOptions` | The rules a host opts in to: `scopeWords` (the rule of scope) and `comparisons` (the rule of comparison); both are off when left out |
| `ScopeWords` | The phrases that say a figure is a total of the whole source, and the phrases of each count scope |
| `DEFAULT_SCOPE_WORDS` | A list of `ScopeWords` to start from, which a host may pass as it is or replace |
| `sentenceOf` | Converts the structured citations of one sentence to `{ text, cites }`, applying the contract's citation rules |
| `HostEvidence` | The typed evidence `checkedTextOf` reads |
| `HostElement` | An element's line, reference, type, names, ends and values |
| `HostRead` | A read or coverage record joined to its line |
| `HostApplicationRead` | A line that is no source read, with the elements it listed and no coverage |
| `HostTypology` | A typology line the host supplies |
| `HostDescription` | An approved description and its line key |
| `HostCount` | A count label with the phrase the text wrote |
| `HostSentValue` | A value as it was sent, a masked one as its mask |
| `HostRankedProperty` | A host-supplied ranked property, already redacted |
| `AdapterFailure` | A problem the contracts do not express, with its key |
| `AdapterProblem` | The kinds of adapter failure, `invalid-part` among them |
| `ContractFailure` | A failure of the contracts, with their codes and paths |
| `CheckedTextFailure` | Either failure of `checkedTextOf` |
| `CheckedTextResult` | The result of `checkedTextOf` |
| `SentenceResult` | The result of `sentenceOf` |

## Running the check off the main thread

```ts
import { JUDGE_MODULE, createCheckRunner, judgeSentences, parseJudged, type HeavyCheck, type JudgeInput, type Judged } from '@neburyx-kit/grounded-answers';

const check: HeavyCheck<JudgeInput, Judged> = {
  name: 'judge-sentences',
  inline: (input) => judgeSentences(input.sentences, input.text, { tableRows: input.tableRows === true }),
  module: JUDGE_MODULE,
  parse: parseJudged,
};
const runner = createCheckRunner();
const outcome = await runner.run(check, { sentences, text }, { timeoutMs: 5000, signal });
```

- **Where a check runs.** The runner keeps the time of the last run of each check, by its name, for the life of the process. A check that measured over the threshold (50 ms unless `thresholdMs` says otherwise)
  runs in a worker thread from then on, so that it does not hold the event loop; one that measures under it again runs in place again. The first run of a check is in place.
- **Refusals, never a value.** For a run in a worker: a worker that fails, loads no such check, ends before it answers or answers something `parse` does not read gives `{ status: 'refused', reason: 'worker-failed' }`; a run that is not
  answered within `timeoutMs` gives `timeout`; a run whose `signal` aborts, or that was already aborted, gives `cancelled` (and starts no worker). The worker is stopped as soon as the result is known. A run in place (the first run of a check, and any run after one that measured under the threshold) runs to its end and does not read `timeoutMs` or `signal`.
- **The cap.** At most `maxWorkers` worker threads run checks at once (one fewer than the processors, and at least one, unless set). A check that waits for a worker counts the wait in its time limit and leaves the line when cancelled.
- **Another worker script.** `workerUrl` names the script that loads a check in a worker thread; the default is the package's own, found beside the runner whether the package runs from source or from its packed JavaScript.
- **Loading.** A worker loads the one module the host names in `HeavyCheck.module`; the runner opens no connection and reads no file or environment variable.

## Line conventions

The text sent is made of lines, and a line is found by its key: one letter followed by a number. Element lines use `n`, `e` and `r` (entities and relationships); a typology line is `t1`, a
coverage line `c1`, a read line `s1`, and a line that says what a type means `m1`. A sentence cites keys.

A key written inside the sentence's own text is handled by where it stands. A held key alone or in a list inside parentheses or brackets (`(n1)`, `(n1, e2)`) is taken out with the space before it,
and the sentence goes on to the other checks. A held key anywhere else stands in the grammar for a name, so the sentence is removed with reason `key`. A group that holds a key the text does not hold is
left in the sentence, and the later checks (the names) remove it.

What each kind of citation may support:

- An **element line** supports the numbers, names, ids, quoted texts and values it holds, and a number that is the count of the cited elements of the type the sentence names. A sentence that cites an
  element is checked for names against the whole text sent, and for numbers against all the lines it cites that are not descriptions (an exact date or time that is a part of an instant on any cited
  line is judged with that instant first).
- A **read line** (`s1`) says what a read found and lists the elements it listed; it supports statements about that read (an absence, a total, all of a set) and only for the elements it listed. A
  sentence that cites only read lines is checked for names against the lines it cites, so it cannot name an element it does not cite.
- A **coverage line** (`c1`) keeps the labels of its counts: a count that is estimated or a lower bound is written with the phrase the host sent for it, and a count that is unknown is never given as a number.
- A **description line** (`m1`) is plain text the operator wrote, no element; a sentence that cites only descriptions and reads is checked for names against the lines it cites, and a number in
  a description does not stand for a number of an element.
- A **typology line** (`t1`) is carried as text the host supplies and supports no number of an element.

## The ten reasons

The built-in checks produce `verdict`, `key`, `citation`, `number`, `count`, `comparison` and `name`. `label`, `cell` and `row` come from a host's own table check and are accepted by statement checks.
`removalNoteOf` writes the note a model is told, one line for each removed sentence: `Removed: "<the sentence as written>" (<the words below>).` The words do not change.

| Reason | Fixed words |
|---|---|
| `verdict` | it states a conclusion about guilt, intent or an offence; describe only what the elements show |
| `key` | it writes an element key in the sentence; keys belong in the list of citations only |
| `citation` | it cites nothing, or cites a key that was not sent, or says that something is absent or not shown, speaks of all of a set, or describes what a read returned, without citing the line or the elements that back it, or is too long to be checked (write shorter sentences, each with its own citations); or it says that something belongs to a named element (a possessive, or "of" the name) without citing a relationship that joins that element: cite a relationship that joins it |
| `number` | a number in it is not on the lines it cites and is not the count of the cited elements of the type it names |
| `count` | it states a number for a count that is not known, or an estimated or lower-bound count without its label as written |
| `comparison` | it compares elements that the lines it cites do not all show, or ranks them (the largest, the smallest, the top, the latest, the earliest, the most or the fewest) in a way that cannot be verified against the cited values: a tie, a value that is missing, masked or of another kind, an element that was not cited, or a property that is not named once; or it says that elements differ, are the same or share something that the cited elements do not show: cite every element compared and the relationships that join them, name the property or the connected element, when it says that they differ, that none have one in common or that only one is in common, limit that statement to what you have with the words "in view" or "among those read"; state a ranking or comparison without words for how large the gap is, and give the cited values instead; or leave the sentence out |
| `name` | it holds a name, an identifier or a quoted text that the text sent does not hold |
| `label` | a column label of the table is not a word of the text sent |
| `cell` | a number in a cell of the row is not on the lines the row cites; in a table the count of the cited elements does not stand for it |
| `row` | the row cites a line that is no element a read returned (a line of a read, a meaning or a note), which a row may not rest on |

The reasons `number` and `count` judge every number a sentence states, in the forms the engine reads: digits of any script (full-width, Arabic-Indic, Devanagari and the rest, with their separators), a figure with a scale word after it (`12 thousand`, `1.2 million`, `2 dozen`, `4 thousand 2 hundred`, `1 and a half million`) as the number it states, and numbers in words with their scales (`four hundred`, `one hundred and five`, `twenty-five hundred`, `a dozen`, `half a million`, `zero`). The words `one` to `ten` alone are ordinary words unless a type name of the text sent follows them. `none` is the number 0 in four closed forms only (see the end of this file). `dozens`, `hundreds`, `a few hundred` and the like state no size and are numbers no line holds. A line of the text sent holds a figure with a scale in both forms, the figure alone and the number it states, since it may also hold a title that writes the figure. Numbers the engine does not read are listed at the end of this file.

A sentence that rests on what is left of a set an earlier sentence spoke of (`the rest`, `the other`, `the remaining`) is removed with that sentence and takes its reason; where that reason is `key` or
`verdict` it takes `citation`. A sentence whose own checks fail takes its own reason.

## Building the input

There are two paths, and each judges with the same engine.

The direct path: build a `CheckedText` yourself (the text sent, the `keys` it holds, the `lines`, the `inexactCounts` with the phrase each is written with, the `unknownCountKeys`, and the optional maps
the checks use) and the sentences as `{ text, cites }`.

```ts
const checked = { text: 'n1: Crate A (id a1)', keys: new Map([['n1', 'entity']]), lines: new Map([['n1', 'Crate A (id a1)']]), inexactCounts: [], unknownCountKeys: new Set() };
judgeSentences([{ text: 'Crate A is listed.', cites: ['n1'] }], checked);
```

The checked path: give `checkedTextOf` the host's typed evidence (`HostEvidence`: the lines, the read and coverage records joined to their line, the ranked values, the count labels with their phrases). It
validates the records with the contracts and returns `{ ok: true, value }` or a failure that forwards the contract's code and path, or names an adapter problem and the key. `sentenceOf` converts the
structured citations of one sentence to `{ text, cites }`: it applies the contract's sentence-citation rules once, against the host's own read and coverage records, and refuses a citation of an element a
read did not list (`unlisted-element`). That is where the checked path refuses more: a `CheckedText` built directly and judged with the host's own `cites` is not held to the rule.

**A source read whose remainder its line does not render.** A source read (`s` key) whose `notRetrieved` count is zero and `lowerBound` or `estimated` normally needs a phrase on its line, like any inexact count. When the line renders none, set `phrases.notRetrievedOmitted: true` on that read and give no `notRetrieved` phrase. The opt-in adds no count and no phrase and keeps the label as the host gave it; `CheckedText.omittedRemainders` then holds the key of the read, so the remainder is never an exact zero. The field is absent when no read uses it. A missing or blank phrase without the opt-in is still `missing-phrase`, a phrase that is not on the line is still `phrase-not-on-line`, and the opt-in anywhere else (a non-zero or an `exact` or `unknown` remainder, a coverage line, or a read that also gives a `notRetrieved` phrase) is refused with `unexpected-omission` at `reads.<n>.phrases.notRetrievedOmitted`. The `retrieved` label and a standalone `HostCount` have no such opt-in. `CheckedText` records the omission and no check of a sentence reads it.

**Evidence that is no source read.** `HostEvidence.applicationReads` takes entries of `HostApplicationRead` (a key in the `s` format, its line and the elements it listed) for lines such as notes the host holds. An entry carries no coverage, count or `inexactCounts` entry; its key joins `readKeys` and the elements it listed join `readElements`. A key that is not an `s` key is `wrong-key-kind`, a key another line holds is `duplicate-key`, and a listed reference that matches no element is `unresolved-reference`, each at `applicationReads.<n>`. A read record with no coverage is still refused in `reads`. `sentenceOf` does not take an application read as a citation.

**A sentence that says what remains.** A sentence that states what is left, not yet retrieved or remaining, in one of a closed list of forms, is kept only when the remainder (`coverage.notRetrieved`) of the source reads and coverage lines it cites backs it. The predicate is `remain`, `remains` or `remaining`, `is left` or `are left`, `left to retrieve`, `not yet retrieved` or `to retrieve`, after a quantity with at most two words between them that are no function word and no type name of an element (`5 matches remain`). The quantities are an absence (`nothing`, `none`, `zero`, `0`, `no more`, `no further`, `no other`), an exact number (digits or words), a lower bound (`at least N`, `N or more`, `≥ N`), a strict lower bound (`more than N`), an upper bound (`at most N`, `no more than N`, `up to N`, `≤ N`) and an estimate (`about N`, `around N`, `roughly N`, `~ N`); the signs read the same with or without a space and with thousands separators, and the longest form wins (`no more than 3` is an upper bound). An absence is backed only by an `exact` zero; an exact number only by an `exact` remainder of that value; a lower bound by an `exact` or `lowerBound` remainder at least as large; a strict lower bound by one that is larger; an upper bound only by an `exact` remainder at most as large; an estimate only by an `estimated` remainder of that value. An `unknown` remainder and a remainder whose read used `notRetrievedOmitted` back no statement of any kind; a lower-bound or estimated zero backs no absence. Each cited source read or coverage line must back the statement; an element, a description or an application read is ignored, and a statement that cites no source read or coverage line is removed. A removed statement has the reason `count`, unless the citation check removes it first. The quantity the rule verified is not read again by the number, count and name checks; every other number, name and statement of the sentence stays under them. A form outside the list (a bound such as `over N` or `fewer than N`, a verb use of `left`, a number followed by the name of an element type, `no one`, a predicate that goes on into other words (`3 links remain valid`, `5 remaining widgets`), a bare `to retrieve` that is not a statement of further matches (`3 calls to retrieve them`), text in straight or curly quotation marks) is left to the existing checks. A number followed by up to two other words before the predicate is read as an exact number, so `2023 deliveries remain` is a statement of 2023. The rule runs only when the checked text has `remainders` (`checkedTextOf` always fills them; a checked text built directly runs without) and does not run on the sentences of a table.

**A count stated beyond its scope.** The rule runs only when the host opts in with `checkedTextOf(evidence, { scopeWords })`, which puts the words in `CheckedText.scopeWords` and fills `CheckedText.lineCounts`: for each line, the labelled counts it holds (the two counts of a read's or a coverage line's coverage, and each `HostCount` given for it), each with its quality, value and scope. Without the words every sentence is judged as before. `ScopeWords` holds `sourceWide`, phrases that say a figure is a total of the whole source, and `byScope`, the phrases of each count scope. `DEFAULT_SCOPE_WORDS` is a list to start from (`in total`, `overall`, `the source holds`, `across the source` and the like; for `input`, `in the input`, `of the input`, `the input read`, `the input held` and the like; for `page`, `the read`, `this read`, `on the page` and the like; for `not-retrieved` and `members` their words); a host passes it, extends it or gives its own. Phrases match whole, case aside, with any white space between their words; words of scope that are not an object, a list that is not one, or a phrase that is empty or not text is refused as `invalid-scope-words`. Each clause of a sentence (split at a mark of punctuation followed by a space, so `1,200` and `0.5` stay whole, and at `but`, `although`, `whereas`, `while`) is read for the figures it states: digits, words (the words `one` to `ten` included, `one` as a pronoun left out: `one of`, `no one`, `the one`) and `a single`; a clause of absence (`no`, `none`, `nothing`, `zero`, `missing` and the other denials of the absence rule, bounds such as `no more than` left out) that speaks of the whole source states zero. A figure that the cited lines hold labelled counts of, none of the scope `source-total`, is removed with the reason `count` unless one of those counts' `byScope` phrases stands in its clause, or anywhere in the sentence when no clause of it speaks of the whole source: a count of the input, a page or what was not retrieved, exact or a bound, may be stated only within its own scope with its label (`the analysis of the input found ≥ 2 loops`), never bare (`there is 1 loop`) and never as a total of the source. A figure of a count that is a bound or an estimate must be written in digits, where the label check reads it: written in words it carries no label and is removed. A figure no cited line holds a labelled count of is left to the other checks, and so is a figure of a `source-total` count. A scope with no phrases in `byScope` can never be stated, so a bare figure of it is removed. The rule matches a figure to the counts by value, not by what was counted: a cited count of 1 makes every stated 1 a figure of its scope (`W-1 is one widget of 3 in the source` is removed beside an input count of 1), and a `source-total` count of 3 of one thing lets a 3 of another pass. A bound with no figure (`the source holds no more`) states no figure and is left to the other checks.

**An absence in a part that was not examined in full.** A read or an application read may give `parts`: each part of what its work examined (for an analysis, each part of its result), by the name its line writes, with `examined` `full`, `partial` or `none`. `CheckedText.readParts` holds them by the key of the line, and is absent when no line gives parts; an empty list gives none. When a cited line gives parts, every clause that says something is absent is held to them: a clause of absence, or one with `no`, `none`, `nothing`, `neither`, `nor`, `zero`, `absent`, `missing`, `lacks` or `not` and up to two words before `any`, the bounds and comparisons `no more`, `no fewer`, `no less`, `no longer`, `no later`, `no earlier`, `no other`, `no doubt`, `no one`, `not only` and `no <word>er than` (up to two words before `than`) left out. Such a clause is kept when it names a part (as a whole word or phrase, singular or plural; a clause that names none takes the parts the clause just before it names, as in `spread: none`, or else the parts the rest of the sentence names) and every part it names is one that each cited line giving that name examined in full. It is also kept when every part it names was not examined in full, it says so (`not run`, `not covered`, `not available`, `not returned`, `stopped`, `skipped`, `cancelled`, `partial` and the like) and it denies nothing with a quantifier (`the burst part was not run, so its results are not available`). Otherwise it is removed with the reason `citation`: a clause that names no part (`nothing was found`, `no element was left out`), an absence in a part a run did not reach or stopped in (`none`), and one in a part examined in part (`partial`). A part with an empty name, a name given twice on one line (case aside), another value of `examined`, a part that is not an object, or `parts` that is not a list is refused as `invalid-part` at `reads.<n>.parts` or `applicationReads.<n>.parts`. Lines with no parts are judged as before.

**A comparison of two values.** When the host opts in with `checkedTextOf(evidence, { comparisons: true })` (`CheckedText.comparisons`), a sentence that compares values is kept only when every value it compares is shown and the order it states holds, strictly. The comparison words are adjectives followed by `than`, `compared with`, `compared to` or `relative to` in the same clause (`larger`, `bigger`, `greater`, `higher`, `later`, `newer`, `more recent` say the first is more; `smaller`, `lower`, `earlier`, `older`, `less recent` say it is less), the words of quantity `more`, `fewer` and `less` only when an element is named after `than`, the verbs `exceed`, `surpass`, `outrank`, `beat`, `outscore` (more) and `trail` (less), and the prepositions `above`, `ahead of` (more), `below` and `behind` (less), each followed by the object (`that of B` and `the score of B` included); a preposition compares only when the sentence names a property, and otherwise states a position (`listed above B`) and is left alone. The subject is the object of the comparison before it when a relative word follows that object (`B, which is higher than C`), or else the list of elements named last before the word, an aside between commas, in brackets or between dashes with a word of its own (`A, unlike B, has …`, `A (unlike B) has …`; a name set off alone, as in `A, B, and C have …` or `the chosen one (A) has …`, is no aside) and the object of an earlier comparison of the sentence left out; the object is the list of elements named first after `than` (or the verb or preposition), or a figure written there; a list is names joined by commas, `and`, `or`, `nor`, `both`, `also`, a repeated `than` or `the <property> of`, each name with or without a possessive, and every subject is compared with every object, and an element named twice among them (`newer than B, and B than C`) is refused; an element named after the object list and before the next comparison word of the clause is refused, since the list did not take it in. The property is the one the sentence names (after the word, before it, or within its clause, singular or plural) among the ordered properties all of them show, or, when it names none, the one ordered property they all show, of a time class for a word of time. Every element must be cited, every value present, unmasked, valid in its class and of one class, and a word of time needs a date or a time. A tie holds for neither word. A property for which no values were sent, a checked text with no `rankedValues` at all, a masked or missing value, something that is no property (a count of related elements, whose bound or unknown label the line writes), a negated comparison (a negation in the clause of the comparison, not in an earlier clause), a comparison with a set no value of which is named (`higher than the others`, `than most`), an uncited element and a name two elements share are removed with the reason `comparison`: silence is no pass. A verb or an adjective with no property named compares on the one ordered property the elements share, so beside two (`A outscores B` where both a score and a level are shown) it is removed: name the property. A comparison word with no element before it, or with neither an element, a figure, a set nor a named property after it (`later than expected`, `listed above`), compares no shown values and is left to the other checks, as are `the higher of the two`, a compound such as `higher-scoring` and a comparison with no `than`, verb or preposition. Without the opt-in the rule does not run.

**A host that copies the checked text.** The rules read `lineCounts`, `scopeWords`, `readParts` and `comparisons` from the `CheckedText`. A host that builds its own object from the result of `checkedTextOf`, field by field, must copy these four, or the rules they belong to stop without an error.

**A value that was sent but has no order.** A present value of an ordered class (`number`, `date`, `dateTime`, `localDateTime`) whose text does not read in its class, such as `1,5` or `2026-02-30`, is kept: the entry holds its key and data class and no order. A sent value agrees with such a ranked value when both are unmasked, of the same class, and wrote the same text; any other difference is still `conflicting-property`. A ranking, a range or a comparison that rests on the order never takes that value as a figure, and reads it as it reads a missing one, so the statement is removed or left unverified. A masked or unavailable value is held the same way and is never an oracle. The sent text of an unmasked value stays in `elementValues` as sent; the "same" and possessive checks read only the entry's key and class, and no check takes that text as its order. `unreadable-ordered-value` stays in `AdapterProblem` for callers that check it exhaustively, and `checkedTextOf` no longer returns it.

```ts
const built = checkedTextOf(evidence);
if (built.ok) {
  const sentence = sentenceOf(text, citations, evidence); // { ok, value: { text, cites } } or a failure
  if (sentence.ok) judgeSentences([sentence.value], built.value);
}
```

## Adding a check

A statement check is a pure function of a sentence and the `CheckedText`, with a name and a reason. Pass it in `statementChecks`. It runs only for a sentence the built-in checks kept, can only remove, and
the first check that refuses decides. A check with an empty or repeated name or a reason outside the ten is refused before anything is judged, and one that throws makes the judgement throw a
`StatementCheckError`. A fork tests a check with `runStatementCheckCases` and `runStatementCheckContract`.

## What the engine does not do

The engine itself runs no worker thread and no timeout (the check runner above does), calls no model, writes no sentence of failure and has no table check; those belong to the host.

It does not read every way of writing a number. These are not judged for `number` or `count`, even when the count they speak of is unknown or inexact: the words from `one` to `ten` when no type name the text sent follows them (`four widgets` is read, `four rows` is not), a half sign (`½`), Roman numerals, a figure with a letter for a scale (`12k`), and `none` outside its four forms (`none yet`, `Status: none`, `set to none`). The forms `, i.e. nine.` and `nine of the two` are kept on purpose. A host that needs more forms refused must refuse them itself.

`none` is the number 0 in four closed forms: `none of the <noun>` (`the`, `these`, `those`, `its`, `their`, `his` or `her` then a noun) only when a cited count is not known, an estimate or a lower bound, and, always, `there is/are/was/were none`, `found/returned/matched/has/have/had none`, and `none was/were/is/are found/linked/connected/returned/matched/shared`. `a half million` is 500000, `a quarter million` 250000, `a score` 20 only where nothing goes on from it and `is`, `was`, `than` or a word of about stands before it (`is a score.`; `a score of 85`, `a score is listed` and `has a score.` are a rating and a noun), `nil` 0, and `a couple of hundred` and `a couple hundred` are a size no line states, as `a few hundred` is. `4 thousand 5` is 4005 and `4 thousand 2 hundred and 5` is 4205. A line that writes a figure with a scale (`members: 5 million`) holds the scaled number alone; the bare figure and the scaled one are both held only for a figure in a quoted title (`12 Thousand Club`), and a line whose property is `none` holds 0.

`none of the filters`, `none of them` and `none other than P` are quantifiers wherever they stand (`found none of the filters`), and are zero only under a count that is not known, an estimate or a lower bound; `none of the 5` names a set and its number is read as any other. A ranking whose figure is written in words is removed, right or wrong: the check reads no figure in words in a ranking. A figure that follows the property, or that stands before the ranking and ends at a mark, a dash or a bracket, or is the subject of `is` (`has nine, the largest mass`, `Nine is the largest mass`), removes it, except a share of a group (`nine of the two`), the group (`of the two`, `among the three`), the size of a counted set (`the two parcels`) and the pronoun `one` (`the other one`). A range with one end in words and the other in digits is read as digits at both ends; a range with both ends in words is removed. A ranking reads a scale after digits (`5 thousand`) as a range does. `one and a quarter million` and `a million and a quarter` are read like the forms with a half.

Known limits of the reading, which the engine shares with the product it was extracted from and which are to be removed when both are corrected together (each has a row in `src/known-limits.test.ts` that records today's behaviour):

- A figure followed by `lakh` or `crore` is read as the figure alone: `1 lakh` passes where 1 is on a cited line.

## How a count is labelled

A count that is estimated or a lower bound is given to `checkedTextOf` with the phrase the text wrote for it, and a sentence that states its number must copy the phrase. Every standalone mention of the value in the sentence (in digits, with a scale, in words, or in straight double quotes) must lie inside an occurrence of the phrase, by position, the commas after a number not being part of its position: `at least 400 rows, at least 400 in all` passes and `400 rows, at least 400 in all` is removed, as is `at least 400 rows, four hundred in all`. The phrase must be written on the line as it is, with the value of the count whole (not cut out of a longer number), and must be in one form: a sign or a word of the list directly before the number, or a mark directly after it, or both, and nothing else.

- Signs before the number: `≥ ≤ > < ~ ≈ ≳ ⩾ ⩽`.
- Words before the number: `at least`, `at-least`, `at most`, `at-most`, `about`, `approximately`, `approx.`, `around`, `over`, `under`, `more than`, `fewer than`, `less than`, `up to`, `upwards of`, `in excess of`, `circa`, `c.`, `est.`, `an estimated`, `estimated`, `estimate:`, `roughly`, `nearly`, `almost`, `some`, `lower bound`, `lower-bound`, `upper bound`, `upper-bound`.
- Marks after the number: `+`, `(estimated)`, `(lower bound)`, `or more`, `or fewer`, `or less`.

A phrase that is only the number, has a unit, a bracket or other words around it, is written in a range, or stands after a negation on the line (`not at least 400`, `no lower bound: 400`, `isn’t`, `nor`, `cannot say`) is refused. Spaces of any Unicode kind are read as ordinary spaces. A count whose quality is unknown or exact takes no phrase.
