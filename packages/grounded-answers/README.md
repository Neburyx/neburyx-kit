# @neburyx-kit/grounded-answers

The answer check engine. It judges the sentences of an answer against the text the answer was written from and removes every sentence that does not hold: a sentence that cites no line, cites a
line that was not sent, writes a number or a name the cited lines do not hold, states a verdict, or makes a statement (a ranking, a comparison, an absence, a total) the cited lines do not back.
Every kept sentence is cited, and no number in it is invented. The package opens no connection and reads no file or environment variable in production code; it is pure data in, data out, and its
input and result survive a structured clone, so a host may run it in a worker thread.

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
| `VERDICT` | The pattern of the words that state a conclusion about guilt, intent or an offence |
| `descriptionHoldsVerdict` | Whether an operator's description of a type holds a word of the verdict list or an undenied conclusion, the type's own names excepted |
| `decimalKey` | Reads a finite number or decimal text as an exact canonical decimal key, or undefined |
| `temporalKey` | Reads a `date`, `dateTime` or `localDateTime` text as an ordered key, or undefined for a value that is not valid in its class |
| `REMOVAL_REASONS` | The ten reasons a sentence is removed for |
| `CheckedText` | What the checks read of the text that was sent |
| `EntityEnd` | An entity an element is or joins: its type and its stable id |
| `Judged` | The result of a judgement |
| `RankedProperty` | A property of an element a ranking may rest on |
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
| `checkedTextOf` | Builds a `CheckedText` from typed host evidence and the contract records, or returns a failure |
| `sentenceOf` | Converts the structured citations of one sentence to `{ text, cites }`, applying the contract's citation rules |
| `HostEvidence` | The typed evidence `checkedTextOf` reads |
| `HostElement` | An element's line, reference, type, names, ends and values |
| `HostRead` | A read or coverage record joined to its line |
| `HostTypology` | A typology line the host supplies |
| `HostDescription` | An approved description and its line key |
| `HostCount` | A count label with the phrase the text wrote |
| `HostSentValue` | A value as it was sent, a masked one as its mask |
| `HostRankedProperty` | A host-supplied ranked property, already redacted |
| `AdapterFailure` | A problem the contracts do not express, with its key |
| `AdapterProblem` | The kinds of adapter failure |
| `ContractFailure` | A failure of the contracts, with their codes and paths |
| `CheckedTextFailure` | Either failure of `checkedTextOf` |
| `CheckedTextResult` | The result of `checkedTextOf` |
| `SentenceResult` | The result of `sentenceOf` |

## Line conventions

The text sent is made of lines, each opened by a key. An element is `n1`, `e1`, `r1` or `a1`; a typology line is `t1`, a coverage line `c1`, a read line `s1`, and a
line that says what a type means `m1`. A sentence cites keys; a key written inside the sentence's own text is taken out when it holds and removes the sentence when it does not. What a citation may
support: an element line supports the numbers, names and values it holds; a read or coverage line supports what it says of the read and only the elements it listed; a typology or description line is plain
text the operator wrote and supports no number of an element.

## The ten reasons

The built-in checks produce `verdict`, `key`, `citation`, `number`, `count`, `comparison` and `name`. `label`, `cell` and `row` come from a host's own table check and are accepted by statement checks.
The fixed words a model is told for each are in `removalNoteOf` and do not change.

## Building the input

Build a `CheckedText` directly, or let `checkedTextOf` build it from the host's evidence and the contract records (`checkReadRecord`, ranked values, count labels). `sentenceOf` is the strict path: it applies
the contract's sentence-citation rules and refuses a citation of an element a read did not list (`unlisted-element`). A `CheckedText` built directly and judged with the host's own `cites` is not
held to that rule.

## Adding a check

A statement check is a pure function of a sentence and the `CheckedText`, with a name and a reason. Pass it in `statementChecks`. It runs only for a sentence the built-in checks kept, can only remove, and
the first check that refuses decides. A check with an empty or repeated name or a reason outside the ten is refused before anything is judged, and one that throws makes the judgement throw a
`StatementCheckError`. A fork tests a check with `runStatementCheckCases` and `runStatementCheckContract`.

## What the engine does not do

It runs no worker thread and no timeout, calls no model, writes no sentence of failure and has no table check; those belong to the host.
