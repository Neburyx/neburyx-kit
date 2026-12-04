# @neburyx-kit/contracts

Shared, language-neutral contracts for the libraries in this repo: counts that carry their quality and scope, references, coverage, bounded graph
projections, citations, tool descriptors and results, analysis results, a `Reader` port with an operation registry, audit events and an external
lookup port. The source of every shape is a JSON Schema file in [`schemas/`](../../schemas/README.md); this package holds the TypeScript bindings,
the checks a schema cannot state, and the ports. It opens no connection and reads no file in production code, and it has one runtime dependency, `zod`.

Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## How a check is layered

1. **Structural.** The JSON Schema and its Zod binding accept and refuse the same documents. A test holds them equal with a stock validator
   (Ajv, strict, draft 2020-12, development only) and a comparison of the schema with the schema the binding produces.
2. **Semantic.** Rules a schema cannot state are pure functions that return `{ code, path }` issues and never a value. A `parse...` function runs the
   binding and then the rules of its shape, and those rules include the rules of the shapes nested in it (a projection runs its coverage, nodes and edges).
3. **Documented.** The sections below say which rules a stock validator performs and which need the semantic functions.

| A stock JSON Schema validator performs | Needs the semantic functions (code) |
|---|---|
| Shapes, required and unknown fields, enums, patterns, bounds, `oneOf` branches | Calendar validity of a date or instant (`invalid-instant`) |
| The canonical text of a value, an instant, an amount, a version, a name | A repeated value key (`duplicate-value-key`); a cut text longer than its limit (`truncated-over-limit`) |
| A count label's quality and value | A coverage whose scopes do not match (`retrieved-scope-mismatch`, `not-retrieved-scope-mismatch`) |
| A non-empty evidence list, closed code lists | Edge and projection consistency (`validity-order`, `observed-order`, `members-with-none`, `partial-is-complete`, `complete-count-mismatch`, `duplicate-member`, `member-count-scope-mismatch`, `repeated-leg`, `leg-mismatch`, `leg-source-mismatch`, `leg-also-edge`, `dangling-end`, `duplicate-node`, `duplicate-edge`, `duplicate-incomplete`, `incomplete-and-linked`, `intermediary-as-node`, `duplicate-reason`) |
| | Citation rules (`unknown-read`, `unknown-coverage`, `unlisted-element`) |
| | Embedded schemas of a tool or operation (`invalid-schema`, `unsupported-schema`) and a result against its output schema (`output-schema-mismatch`, `output-schema-unsupported`, `citations-required`) |
| | Analysis results (`duplicate-skip-code`, `skip-scope-mismatch`, `duplicate-count-name`, `refused-with-findings`) |
| | Read and audit rules (`budget-without-continuation`, `result-outcome-mismatch`) |

## Counts: quality and scope

A count label is `{ quality, scope, value? }`. Read it as "this many, this sure, counted over this". `exact` is the number counted over its scope; `lowerBound`
means at least that many; `estimated` is a source's own estimate (it may carry the time the source computed it); `unknown` has no value. A scope is a name
such as `input` (what an analysis was given), `page` (one read), `not-retrieved` (what a loaded element has beyond what was loaded), `members` (the members of
an aggregate) or `source-total` (a total the source reports). A consumer never presents a weaker label as an exact total and never adds counts of different
scopes. A count over the input is exact within the input; the total in the source keeps its own label.

## Coverage

A coverage says how much of a source a result saw: `retrieved`, `notRetrieved` and `uncounted`. `retrieved` counts the physical relationships loaded: a stored
edge counts 1, an aggregate counts its member count (with the weakest quality among them), a value-carrying link counts its two legs and a derived edge counts
none. It carries the coverage's own scope (`input` or `page`). `notRetrieved` counts what the loaded elements have beyond that, with the scope `not-retrieved`,
and `uncounted` is how many loaded elements the remainder could not be counted for. When `notRetrieved` is `estimated`, `lowerBound` or `unknown`, a consumer
shows that weaker label and never an exact total. For example, two stored edges, one aggregate of 7 members with quality `estimated` and one value-carrying
link make a `retrieved` of 11 with quality `estimated`. `retrieved` counts what was loaded from the source, whether or not the projection holds an edge for it: a lone
leg of a link that could not be built is counted and listed as an incomplete link.

## References

An element reference is `{ sourceId, entityType, stableId }`. An evidence reference has one of four forms: `stored` (one relationship, naming its type and the
entity types of its ends, because a stable ID is unique per relationship type and mapping row, not across types), `aggregate` (all relationships of one type
between two elements), `derived` (a rule ID and its numeric rule version, with optional supporting references) and `via` (an intermediary and the two stored
legs that meet at it: the first leg runs into the intermediary, the second runs out of it, they are different relationships and both come from the reference's source;
legs that do not meet in this order are refused with `leg-mismatch`). A stored edge that ends at an intermediary of a link is `leg-also-edge` when it is a leg and
`dangling-end` otherwise, because an intermediary is never a node. A host maps its own relationship records to these forms and puts a derived rule's version in the reference.

A projection edge's `direction` is `directed` or `undirected`. A host whose records give a direction (such as `from-to`, `out` or `in`) maps a directional value
to `directed` and any other to `undirected`, always with `from` and `to` as stored; nothing is inferred from the order of the ends of an `undirected` edge.

## Values, roles, instants and amounts

A property value is `present` (with `dataClass` and the canonical `text` of that class), `masked` or `unavailable`; the last two carry nothing, so they cannot be
read or compared as a value. An absent key means the host did not project that property; `unavailable` means it could not be read. A host that bounds the
size of a value labels what the bound changed with `truncated: { limit }`, the limit in UTF-8 bytes (a positive whole number): a `text` value cut to the limit
carries the start of its text, no longer than the limit, and the label; a value of any class left out whole because it was over the limit is `unavailable` with
the label, since part of a number, a date or a list would read as another value. No other value carries it: a `masked` value never does, and a cut text is never
a ranked value. A label with no `limit`, a limit that is not a positive whole number, or an extra key is refused, and `parseReadResult`, `parseNode` and every
shape holding values keep the label as given. A cut text is only the start of a value: two cut texts that read the same may be different values. Canonical forms: a number is
a decimal with no leading zeros, no plus sign and no trailing fractional zeros; a date is `YYYY-MM-DD`; an instant is UTC with a trailing `Z` and an optional
fraction of up to nine digits; a local date-time has no zone. An amount is a non-negative canonical decimal and a unit label. `compareNumbers` orders decimals
exactly with no rounding, and `compareDates`, `compareDateTimes` and `compareLocalDateTimes` order times. A `role` is an optional non-empty text the host gives
from its own mapping; an unmapped element has none.

## Projections

A projection is bounded: nodes, edges, incomplete links and a coverage. An edge is a stored, derived or value-carrying edge (one edge each) or an aggregate that
keeps its member count and says how much member data was read. A projection may not hold an edge whose end names no node of `nodes` and is not an intermediary
(`dangling-end`); a `Reader` page may, because the end nodes can come on another page.

## Citations and the answer check

These contracts supply what an answer check reads: citation kinds, read and coverage records, ranked values, and the value shape from which the check's per-element
values are assembled. The sentence lines, keys, element types, names and ends are built by the answer-check package's own adapter from the reply, not by this
package.

## Tools, operations and the `Reader` port

A tool descriptor names a tool (a lower-case name of up to 64 characters), its Semantic Versioning version, its kind (`read`, `analysis`, `screening`), a relative
cost class a host maps to its own budgets and the JSON Schema of its input and output. The envelope and its embedded schemas are checked separately: the envelope by
its binding, the embedded schemas by `checkDescriptorSchemas`. A host-owned dispatch ID and any alias shown to a model are separate from the canonical `name` and
are not part of this contract. What a model may see of a result is the host's decision.

Embedded schemas are draft 2020-12 documents whose root is an object schema and that use only these keywords: `$schema`, `$defs`, `$ref (local)`, `additionalProperties`, `allOf`, `anyOf`, `const`, `description`, `enum`, `exclusiveMaximum`, `exclusiveMinimum`, `items`, `maxItems`, `maxLength`, `maximum`, `minItems`, `minLength`, `minimum`, `oneOf`, `pattern`, `properties`, `required`, `title`, `type`. Anything else is
`unsupported-schema`. `type` is a single name (a list of types is `invalid-schema`), a `$ref` that returns to itself without reading into the value is `invalid-schema`,
and a value's own keys are what is read (an inherited name such as `constructor` is not a key). The package checks values against them with its own small evaluator, and a test shows its verdicts equal Ajv's on every keyword.

A `ReadRequest` has `operation`, optional `version`, `parameters`, optional `limits` (`pageSize` and `deadlineMs`, in milliseconds) and an optional opaque
`continuation`. It has no field for query text, and any other field is refused. `createOperationRegistry` takes operation descriptors (a duplicate name and version,
an invalid parameter schema or an unsupported keyword throws a `RegistrationError`), and `check(request)` returns `{ ok: true, request }` or `{ ok: false, code, path }`
with `code` one of `invalid-request`, `unregistered-operation` and `invalid-parameters`, in that order of precedence, before any dispatch. The path names the
failing parameter and never its value. A request with no `version` resolves to the only registered version and is an `invalid-request` when several are registered.

The `Reader` port is `read(request, signal)`; a result is `ok`, `partial` (with a non-empty `notRead`; a stop on budget uses the code `budget` and a
`continuation`), `refused` or `failed`. Dispatch, authorization, budgets and audit stay in host code, and refusing a model's choice of operation is the host's.
An implementation rejects when the signal is aborted.

## Analysis results

Every algorithm returns one `AnalysisResult`: its name and version, its settings, an input coverage (scope `input`), findings (each with an algorithm-owned
payload, a non-empty evidence list and named counts), what it skipped (closed codes, each with a count over the input) and how it completed (`complete`,
`partial` with what was not done, or `refused` with a closed code and no findings).

## Audit events and the `AuditSink` port

A model-call record holds the model label, the prompt's identifier, version and SHA-256, the usage (known or unknown) and the outcome; it has no field that can
hold a prompt, a question or a reply. An audit event wraps one model call, tool call or operation call with a lower-case event identifier, an instant, labels for
the action, actor and trace, up to 20 element references and a result that must follow the detail's outcome. It has no field for a prompt, a reply, a parameter
or a property value; its text fields are labels, instants, codes and counts.

`AuditSink.record(event, signal)` resolves when the host has accepted the event under its own durability rules and rejects when it cannot. This package promises no
durable write. A caller records a failed or cancelled call before it rethrows, and a sink must not drop an event because the call's own signal is aborted.

## External lookups

`LookupProvider.lookup(request, signal)` only receives a request the host already approved; confirmation, transport and disclosure are the host's, and no
implementation ships here. Every returned item has `origin` `external` and provenance, and holds no evidence reference, so an external result is never graph
evidence. Cancellation rejects the promise; it is never reported as `not-found` or `unavailable`.

## Adding a shape

1. Write `schemas/<name>.schema.json` with the `$id` `https://neburyx-kit.example/schemas/<name>` and `$ref` to other shapes by their `$id`.
2. Write the Zod binding and, if needed, a semantic function, and register both in `CONTRACT_SHAPES` with `defineShape`.
3. Add fixtures under `schemas/fixtures/<name>/`: `valid/`, `invalid/` (refused by the schema) and `semantic-invalid/` (accepted by the schema, refused by the
   semantic function; the file name starts with the code, then `__`, then a case name).
4. Run the package tests: the harness compares the schema with the binding on every fixture and on the normalized constraints.

## Test support (`@neburyx-kit/contracts/testing`)

The installed package ships its `schemas/` folder (with every fixture) and a second entry point, `@neburyx-kit/contracts/testing`, so a fork can run the same
contract suite on its own bindings. It is the only subpath besides the main entry, and the main entry exports none of these names. It needs Ajv, an optional
peer dependency at the exact version this package is developed with; the main entry works without it, and `zod` stays the only dependency. A suite run returns
problems (a shape name and a message) and never prints a fixture value; a fixture that is not valid JSON is reported by shape and file name only.

| Name | What it does |
|---|---|
| `runContractSuite` | Runs the suite on the shipped schemas and shapes, or on the `folder` and `shapes` the caller gives, and returns the problems |
| `runHarness` | The same suite with both options required |
| `listFixtures` | The fixtures of one shape and kind in a schemas folder |
| `HarnessOptions` | The `folder` and `shapes` a suite run takes |
| `HarnessProblem` | One problem: `shape` and `message` |
| `Fixture` | One fixture: its shape, kind, name and value |

The shipped script runs the suite from a shell and exits 0 when it finds no problem and 1 otherwise, printing each problem as `<shape>: <message>`:

```bash
node node_modules/@neburyx-kit/contracts/dist/testing/run.js [--schemas <folder>]
```

## API reference

Every export of `src/index.ts`. A test fails when this table and the exports disagree.

| Export | What it is for |
|---|---|
| `AggregateEvidenceRef` | Type of an aggregate reference. |
| `aggregateEvidenceRefSchema` | Binding for an aggregate reference: all relationships of one type between two elements. |
| `AggregateMember` | Type of a member. |
| `Amount` | Type of an amount. |
| `AMOUNT_PATTERN` | Pattern of an amount value: a non-negative canonical decimal. |
| `amountSchema` | Binding for an amount: a canonical decimal and its unit. |
| `AnalysisResult` | Type of an analysis result. |
| `analysisResultSchema` | Binding for the one result of every algorithm. |
| `AUDIT_RESULTS` | The results of an audit event. |
| `AuditDetail` | Type of an event detail. |
| `auditDetailSchema` | Binding for the detail of an event, discriminated by `kind`. |
| `AuditEvent` | Type of an event. |
| `auditEventSchema` | Binding for one neutral audit event. |
| `AuditResult` | Type of an event result. |
| `AuditSink` | The port a host implements to take audit events. |
| `checkAnalysisResult` | Semantic rules of an analysis result: `duplicate-skip-code`, `skip-scope-mismatch`, `duplicate-count-name`, `refused-with-findings`, and the input coverage rules. |
| `checkAuditEvent` | Semantic rules of an event: the result follows the outcome (`result-outcome-mismatch`) and the instant exists. |
| `checkCitation` | Semantic rules of one citation: an element citation's reference follows the rules of its form. |
| `CheckCode` | Codes a registry check may return. |
| `checkCountInstants` | Finds every estimated count inside a value whose `observedAt` is not a day that exists (`invalid-instant`). |
| `checkCountLabel` | Semantic rule of a count label: its `observedAt` instant must exist. |
| `checkCoverage` | Semantic rules of a coverage: the retrieved count carries the coverage scope, the not-retrieved count carries `not-retrieved`, and an estimate's instant exists. |
| `checkDescriptorSchemas` | Checks the embedded schemas of a tool descriptor against the supported subset. |
| `checkEdge` | Semantic rules of one edge (time order, member consistency, instants). |
| `checkEmbeddedSchema` | Checks an embedded schema against the supported subset; returns `invalid-schema` or `unsupported-schema` with a keyword path. |
| `checkEvidenceRef` | Semantic rules of an evidence reference: a `via` link's legs differ (`repeated-leg`), meet at the intermediary in order (`leg-mismatch`) and come from its source (`leg-source-mismatch`). |
| `checkFinding` | Semantic rules of one finding: its evidence, a count name used once (`duplicate-count-name`), and its counts' instants. |
| `checkIncompleteLink` | Semantic rules of an incomplete link (a reason is listed once). |
| `checkInputCoverage` | Semantic rules of an input coverage. |
| `checkInstant` | Semantic rule of an instant: the day must exist (`invalid-instant`). |
| `checkLookupResult` | Semantic rule of a lookup result: the retrieval instant exists. |
| `checkMember` | Semantic rules of one listed member: its instants and values. |
| `checkNode` | Semantic rules of a node (its values). |
| `checkProjection` | Semantic rules across a projection: its coverage, each node and edge, dangling ends, repeats and how intermediaries are used. |
| `checkRankedValues` | Semantic rules of ranked values (the rules of values). |
| `checkReadRecord` | Semantic rules of a read record: its coverage. |
| `checkReadResult` | Semantic rules of a read result: its coverage, each node and edge it holds, and that a budget stop has a continuation (`budget-without-continuation`). |
| `CheckResult` | Result of a registry check. |
| `checkSentenceCitations` | Semantic rules of one sentence's citations: `unknown-read`, `unknown-coverage`, `unlisted-element`. |
| `checkToolResult` | Checks a tool result against its descriptor: output against the output schema, citations for `read` and `analysis`. |
| `checkValue` | Semantic rules of one value: a date or instant names a day that exists (`invalid-instant`), and a cut text is no longer than its limit in UTF-8 bytes (`truncated-over-limit`). |
| `checkValues` | Semantic rules of a list of values: a key may appear once (`duplicate-value-key`), a date or instant must exist (`invalid-instant`) and a cut text keeps to its limit (`truncated-over-limit`). |
| `Citation` | Type of a citation. |
| `citationSchema` | Binding for a citation: element, read, coverage or description. |
| `compareDates` | Orders two dates. |
| `compareDateTimes` | Orders two instants, fractions included. |
| `compareLocalDateTimes` | Orders two local date-times. |
| `compareNumbers` | Orders two canonical decimal texts exactly, with no rounding. |
| `CompiledSchema` | Type of a compiled checker. |
| `compileEmbeddedSchema` | Compiles an embedded schema into a checker that reports the path of the first failure, never a value. |
| `Completion` | Type of a completion. |
| `completionSchema` | Binding for how an analysis completed: `complete`, `partial` or `refused`. |
| `CONTRACT_SHAPES` | Every shape by the name of its schema file: its binding and its semantic function. |
| `ContractIssue` | One failure: a `path` and a `code`. |
| `COST_CLASSES` | Relative cost classes: `low`, `medium`, `high`. |
| `CostClass` | Type of a cost class. |
| `COUNT_QUALITIES` | The four count qualities: `exact`, `estimated`, `lowerBound`, `unknown`. |
| `COUNT_SCOPES` | The scope names the libraries use: `input`, `page`, `not-retrieved`, `members`, `source-total`. |
| `CountLabel` | Type of a count label. |
| `countLabelSchema` | Binding for a count label: quality, scope and, unless unknown, a whole value. |
| `CountScope` | Type of a scope text. |
| `countScopeSchema` | Binding for a scope text. |
| `Coverage` | Type of a coverage. |
| `COVERAGE_SCOPES` | The scopes a coverage may have: `input` or `page`. |
| `coverageSchema` | Binding for how much of a source a result saw. |
| `createOperationRegistry` | Creates a registry that checks a request before dispatch. |
| `DATE_PATTERN` | Pattern of a date value. |
| `defineShape` | Builds a shape entry from a binding and an optional semantic function; a fork uses it to add a shape. |
| `derivedEvidenceRefSchema` | Binding for a derived reference: a rule, its version and the ends, with optional supporting references. |
| `DIRECTIONS` | The edge directions: `directed` and `undirected`. |
| `edgeSchema` | Binding for an edge: stored, derived, value-carrying or aggregate. |
| `ElementRef` | Type of an element reference. |
| `elementRefSchema` | Binding for an element reference: source, entity type and stable ID. |
| `EVENT_ID_PATTERN` | Pattern of an event identifier: lower-case 8-4-4-4-12 hexadecimal. |
| `EvidenceRef` | Type of an evidence reference. |
| `evidenceRefSchema` | Binding for any evidence reference, discriminated by `form`. |
| `Finding` | Type of a finding. |
| `findingCountSchema` | Binding for a named count of a finding. |
| `findingSchema` | Binding for one finding: payload, evidence and counts. |
| `INCOMPLETE_REASONS` | Why a link could not be built: `leg-missing`, `leg-masked`, `leg-unauthorized`, `page-partial`. |
| `IncompleteLink` | Type of an incomplete link. |
| `incompleteLinkSchema` | Binding for an intermediary the host could not turn into a link, with reasons. |
| `InputCoverage` | Type of an input coverage. |
| `inputCoverageSchema` | Binding for a coverage whose scope is `input`. |
| `INSTANT_PATTERN` | Pattern of an instant: UTC with an optional fraction of up to nine digits. |
| `instantSchema` | Binding for an instant text. |
| `isJsonValue` | Whether a value is JSON: no `undefined`, function, symbol, `BigInt`, non-finite number, class instance or cycle. |
| `isValidDate` | Whether a date or instant text names a day that exists. |
| `isValidInstant` | Same check, named for instants. |
| `JsonObject` | Type of a JSON object. |
| `jsonObjectSchema` | Binding for a JSON object (run-time check of the values). |
| `JsonValue` | Type of a JSON value. |
| `LABEL_PATTERN` | Pattern of a label (names, actors, traces, actions): up to 200 characters of letters, digits and `._:/-`. |
| `LOCAL_DATE_TIME_PATTERN` | Pattern of a local date-time value (no zone). |
| `LookupItem` | Type of an external item. |
| `lookupItemSchema` | Binding for one external item; its `origin` is always `external`. |
| `LookupProvider` | The port an external lookup is asked through. |
| `LookupRequest` | Type of a lookup request. |
| `lookupRequestSchema` | Binding for what an approved lookup is asked. |
| `LookupResult` | Type of a lookup result. |
| `lookupResultSchema` | Binding for what a lookup returns. |
| `MAX_AUDIT_SUBJECTS` | The most elements an event may name, 20. |
| `MAX_COUNT_VALUE` | The largest whole count a label may carry (the largest safe integer). |
| `MAX_SCOPE_LENGTH` | The longest scope text, 64 characters. |
| `MEMBER_DATA_STATES` | How much member data an aggregate edge carries: `none`, `partial`, `complete`. |
| `memberSchema` | Binding for one listed member of an aggregate. |
| `MODEL_FAILURES` | The closed failures of a model call. |
| `ModelCallRecord` | Type of a model-call record. |
| `modelCallRecordSchema` | Binding for one model call. |
| `ModelFailure` | Type of a model failure. |
| `NAME_PATTERN` | Pattern of a tool, operation or algorithm name. |
| `nameSchema` | Binding for a name. |
| `nodeSchema` | Binding for a node: reference, optional role and values. |
| `NUMBER_PATTERN` | Pattern of the canonical text of a number value. |
| `OperationDescriptor` | Type of an operation descriptor. |
| `operationDescriptorSchema` | Binding for an operation: name, version and parameter schema. |
| `OperationRegistry` | Type of a registry. |
| `parseAmount` | Parses an amount. |
| `parseAnalysisResult` | Parses an analysis result and runs its rules. |
| `parseAuditEvent` | Parses an event and runs its rules. |
| `parseCitation` | Parses a citation. |
| `parseCountLabel` | Parses a count label; returns a result with the failing paths, never a value. |
| `parseCountScope` | Parses a scope text. |
| `parseCoverage` | Parses a coverage and runs its semantic rules. |
| `parseElementRef` | Parses an element reference. |
| `parseEvidenceRef` | Parses an evidence reference. |
| `parseInstant` | Parses an instant and checks the day exists. |
| `parseLookupRequest` | Parses a lookup request. |
| `parseLookupResult` | Parses a lookup result and runs its rule. |
| `parseModelCallRecord` | Parses a model-call record. |
| `parseNode` | Parses a node and runs its semantic rules. |
| `parseProjection` | Parses a projection and runs its semantic rules. |
| `parseRankedValues` | Parses ranked values and runs their rules. |
| `parseReadRequest` | Parses a read request. |
| `parseReadResult` | Parses a read result and runs its rule. |
| `ParseResult` | Either `{ ok: true, value }` or `{ ok: false, issues }`. |
| `parseSentenceCitations` | Parses a sentence's citations with its read records and runs the rules. |
| `parseToolDescriptor` | Parses a tool descriptor and checks its embedded schemas. |
| `parseToolResult` | Parses a tool result. |
| `parseWith` | Parses an input with any binding and reports where and why it failed, never the offending value. |
| `Projection` | Type of a projection. |
| `ProjectionEdge` | Type of an edge. |
| `ProjectionNode` | Type of a node. |
| `projectionSchema` | Binding for a bounded projection: nodes, edges, incomplete links and coverage. |
| `PropertyValue` | Type of a property value. |
| `propertyValueSchema` | Binding for a property value: present (canonical text per class), masked or unavailable; a text cut to a limit and a value left out over one carry `truncated: { limit }`. |
| `RankedValue` | Type of a rankable value. |
| `RankedValues` | Type of ranked values. |
| `rankedValueSchema` | Binding for a value a ranking may compare (never one carrying `truncated`). |
| `rankedValuesSchema` | Binding for the values of one element a ranking may compare. |
| `Reader` | The port a source adapter implements. |
| `ReadRecord` | Type of a read record. |
| `readRecordSchema` | Binding for a read the host ran (with what it listed) or a coverage line. |
| `ReadRequest` | Type of a read request. |
| `readRequestSchema` | Binding for what a `Reader` is asked; it has no field for query text. |
| `ReadResult` | Type of a read result. |
| `readResultSchema` | Binding for what a `Reader` returns. |
| `REFUSAL_CODES` | The closed reasons an analysis may refuse. |
| `RefusalCode` | Type of a refusal code. |
| `RegistrationError` | Thrown when a registry is created with an operation it cannot serve; carries a code and a path, never a value. |
| `RegistrationErrorCode` | Codes of a registration error. |
| `SchemaIssue` | One embedded-schema failure: a code and a keyword path. |
| `SCOPE_PATTERN` | The pattern of a scope: a lower-case word with hyphens, optionally followed by `:` and a qualifier. |
| `SemanticIssue` | One semantic failure: a stable `code` and a `path`. |
| `SEMVER_PATTERN` | Pattern of a Semantic Versioning 2.0.0 version. |
| `semverSchema` | Binding for a version. |
| `SentenceCitations` | Type of a sentence's citations. |
| `sentenceCitationsSchema` | Binding for the citations of one sentence with the read records they refer to. |
| `SHA256_PATTERN` | Pattern of a SHA-256 in lower-case hexadecimal. |
| `ShapeEntry` | A binding with the semantic function that runs after it. |
| `SKIP_CODES` | The closed reasons an analysis may skip input. |
| `SkipCode` | Type of a skip code. |
| `skippedSchema` | Binding for a skipped-input entry. |
| `STABLE_CODE_PATTERN` | Pattern of a stable machine-readable code. |
| `stableCodeSchema` | Binding for a stable code. |
| `StoredEvidenceRef` | Type of a stored reference. |
| `storedEvidenceRefSchema` | Binding for a stored reference: one relationship. |
| `SUPPORTED_SCHEMA_KEYWORDS` | The JSON Schema keywords an embedded schema may use. |
| `TOOL_KINDS` | Tool kinds: `read`, `analysis`, `screening`. |
| `ToolDescriptor` | Type of a tool descriptor. |
| `toolDescriptorSchema` | Binding for what a tool is. |
| `ToolKind` | Type of a tool kind. |
| `ToolResult` | Type of a tool result. |
| `toolResultSchema` | Binding for a tool result: `ok`, `partial`, `refused` or `failed`. |
| `UNIT_PATTERN` | Pattern of an amount unit label. |
| `usageSchema` | Binding for token usage, known or unknown. |
| `viaEvidenceRefSchema` | Binding for a value-carrying link built through an intermediary, with its two stored legs. |
