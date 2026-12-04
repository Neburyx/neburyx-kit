# Changelog

## Unreleased

## 0.2.0 - 2026-12-04

### Added

- An optional `truncated: { limit }` label on property values (the limit in UTF-8 bytes, a positive whole number): a `text` value cut to a limit carries the start of its text and the label, and a value left out whole over a limit is `unavailable` with the label. `propertyValueSchema`, `nodeSchema`, `readResultSchema`, `parseReadResult` and every shape holding values accept the label and keep it as given; a label with no `limit`, an invalid limit or an extra key is refused, and so is the label on a `masked` value, on a present value of another class and on a ranked value. Values with no label read exactly as before.
- The semantic code `truncated-over-limit` from `checkValue` and `checkValues`: a cut text longer than its limit in UTF-8 bytes.
- Fixtures of `property-value` for a cut text, a value left out, and each refused label.

## 0.1.0 - 2026-12-03

### Added

- First release: the shared contracts of the libraries (counts with their quality and scope, references, coverage, bounded graph projections, citations, tool descriptors and results, analysis results, the `Reader` port with its operation registry, audit events and the external lookup port), their JSON Schemas and fixtures, the checks a schema cannot state, and the contract suite in `./testing`.
