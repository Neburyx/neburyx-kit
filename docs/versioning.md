# Versioning and changelogs

Every package in this repository has its own [Semantic Versioning](https://semver.org) version in its `package.json` and its own `CHANGELOG.md`.
A package is released as a tagged, checksummed tarball (see the [release checklist](release-checklist.md)); a version is never reused.

## What a version change means

What counts is the public surface of the package: the names its entry points export, the schemas and fixtures it ships, the semantic codes its
checks return, and the names of its `./testing` entry point. A name that no entry point exports is internal and may change in any release.

| Change | Major | Minor | Patch |
|---|---|---|---|
| An exported name (function, constant, type, port) | Removed or renamed; a changed signature, a narrower accepted input or a changed meaning of a result | Added; a wider accepted input | Behaviour that matches its documentation again; no change to a signature |
| A shipped schema | A property or value that was accepted is refused, a required property is added, a `$id` changes | A shape or an optional property is added | A description or an example changes |
| A shipped fixture | A `valid` fixture becomes refused, or an `invalid` one becomes accepted | A fixture is added | A fixture is corrected to match its documented verdict |
| A semantic code | A code is removed, renamed or returned for a document it accepted before | A code is added | The rule is unchanged and the path it reports is more precise |
| A `./testing` name | The same as an exported name | The same as an exported name | The same as an exported name |
| Dependencies | A runtime dependency is added, or one changes major version, or a peer dependency range narrows | A runtime dependency moves within its compatible range, or a peer dependency range widens | A development-only dependency changes (no change to what the package ships) |

Before `1.0.0` a minor version may carry what a major version would; the changelog says so under `Changed` or `Removed`.

## The changelog

One file `CHANGELOG.md` per package, beside its `package.json`:

```markdown
# Changelog

## Unreleased

## 0.1.0 - 2026-01-31

### Added
- A line for each exported name, shape or code that is new.

### Changed
### Deprecated
### Removed
### Fixed
```

- The first heading is `# Changelog`, the second is `## Unreleased`, and each release follows as `## <version> - <date>` (an ISO date), newest first.
- A release entry uses only the sections `Added`, `Changed`, `Deprecated`, `Removed` and `Fixed`, and leaves out an empty one.
- A line names what a reader of the public surface sees, in the words of the documented API. It names no private ID, planning name or private document.
- Work in progress goes under `Unreleased`; the release step moves it under the new version heading and sets the date.
