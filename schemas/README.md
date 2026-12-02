# schemas

JSON Schema sources (draft 2020-12) for the shared contracts of `@neburyx-kit/contracts`. They are the source of truth: another language checks its own
data against these files, and the package's Zod bindings are held equal to them by a test.

## Conventions

- One file per shape: `schemas/<name>.schema.json`, with the `$id` `https://neburyx-kit.example/schemas/<name>`.
- A shape refers to another by its `$id` in a `$ref`; the test loader resolves every reference inside this folder and fails on one that does not resolve.
- A fixed record sets `additionalProperties` to `false`. A union of records is a `oneOf` or `anyOf` with one branch per form.
- No `format` keyword is used: the text rules are shared patterns, so every validator reads them the same way.
- Instants are UTC (`...Z`) with an optional fraction of up to nine digits; whether the day exists is a semantic rule, not a schema rule. A value's text is the canonical
  text of its class. A count's scope is a lower-case word with hyphens, optionally followed by `:` and a qualifier, at most 64 characters.

## Fixtures

`fixtures/<name>/` holds three folders, each file one JSON document:

| Folder | Holds |
|---|---|
| `valid/` | Documents the schema and the semantic rules accept |
| `invalid/` | Documents the schema refuses |
| `semantic-invalid/` | Documents the schema accepts and a semantic rule refuses; the file name is `<code>__<case>.json`, where `<code>` is the code the rule returns |

## Shapes

| File | What it describes |
|---|---|
| `aggregate-evidence-ref.schema.json` | Aggregate evidence reference: All relationships of one type between two entities, when no single one is named. |
| `amount.schema.json` | Amount: An exact non-negative decimal with the unit it is in. |
| `analysis-result.schema.json` | Analysis result: The one serializable result of every algorithm: its settings, input coverage, findings, what it skipped and how it completed. |
| `audit-event.schema.json` | Audit event: One neutral event for a model call, tool call or operation call. |
| `citation.schema.json` | Citation: What a statement rests on: an element or an evidence reference, a read that listed elements, a coverage line, or an approved description. |
| `count-label.schema.json` | Count label: A count with its quality and scope. |
| `count-scope.schema.json` | Count scope: What a count is over: a name, optionally followed by a colon and a detail. |
| `coverage.schema.json` | Coverage: How much of the source a result saw. |
| `derived-evidence-ref.schema.json` | Derived evidence reference: A relationship a rule derived, with the version of the rule and, optionally, the stored or aggregate references it rests on. |
| `edge.schema.json` | Projection edge: An edge of a projection. |
| `element-ref.schema.json` | Element reference: One entity of one source: the source, its entity type and its stable ID. |
| `evidence-ref.schema.json` | Evidence reference: The physical evidence an element or result rests on, in one of four forms named by `form`. |
| `finding.schema.json` | Finding: One result of an algorithm: a payload the algorithm owns, the evidence it rests on, and named counts. |
| `incomplete-link.schema.json` | Incomplete link: An intermediary the host could not turn into a value-carrying link, and why. |
| `input-coverage.schema.json` | Input coverage: How much of the input an analysis saw: coverage with the scope fixed to input. |
| `instant.schema.json` | Instant: A UTC instant with an optional fraction of up to nine digits. |
| `lookup-request.schema.json` | Lookup request: What an external lookup is asked, bound to the host's record of the payload the investigator approved. |
| `lookup-result.schema.json` | Lookup result: What a lookup returns: found items that are always external, nothing found, or unavailable with a code. |
| `member.schema.json` | Aggregate member: One physical member of an aggregate, listed only when an authorized, bounded read returned it. |
| `model-call-record.schema.json` | Model call record: One model call: model, prompt version and hash, usage and outcome. |
| `node.schema.json` | Projection node: One element of a projection: its reference, the role the host gave it from its mapping (none when unmapped) and its values. |
| `operation-descriptor.schema.json` | Operation descriptor: An operation a registry may serve: its name, version and the JSON Schema of its parameters. |
| `projection.schema.json` | Subgraph projection: What a host passes to an algorithm: the coverage of what it loaded, its nodes, its edges, and the intermediaries it could not turn into links. |
| `property-value.schema.json` | Property value: A value of a property of an element. |
| `ranked-value.schema.json` | Ranked value: A value a ranking statement can rest on: the classes that have an order. |
| `ranked-values.schema.json` | Ranked values: The values of one element that a ranking may compare; text is the canonical text of each value's class. |
| `read-record.schema.json` | Read record: A read the host ran, with what it listed, or a coverage line that lists nothing and so cannot stand for an element. |
| `read-request.schema.json` | Read request: What a reader is asked: a registered operation by name, typed parameters, optional limits (deadlineMs in milliseconds) and an opaque continuation. |
| `read-result.schema.json` | Read result: What a reader returns: ok, partial (with what was not read), refused or failed (a code and no elements). |
| `sentence-citations.schema.json` | Sentence citations: The citations of one sentence and the read records they may name. |
| `stored-evidence-ref.schema.json` | Stored evidence reference: A stored relationship. |
| `tool-descriptor.schema.json` | Tool descriptor: What a tool is: its name, version, kind, relative cost class and the JSON Schema of its input and output. |
| `tool-result.schema.json` | Tool result: One result with one status: ok, partial (with what was left out), refused or failed (a code and nothing else). |
| `via-evidence-ref.schema.json` | Via evidence reference: A link a host builds through an intermediary: the intermediary and the two stored legs that meet at it. |
