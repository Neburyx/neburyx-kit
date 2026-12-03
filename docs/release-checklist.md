# Release checklist

How a package becomes a tagged, checksummed tarball. Nothing in this list pushes a tag, publishes a package or fetches a kit package from anywhere but
the local folder of scanned tarballs. Run it from a clean checkout of the commit to be released, with the checks of the private hooks available on this
machine (their folder is given by local path).

Run every command from the repository root. First run `pnpm install --frozen-lockfile` and `pnpm check` on the commit and note the result for the record. The steps from the frozen install through the deletion of the tag run through the release runner, which stops at the first step that does not exit 0.
It exits `3` once, at the review pause: that is expected. The install check and the evidence come after, by hand.

| Exit | Meaning |
|---|---|
| `0` | The steps ran and every one exited 0 |
| `1` | A step failed, a digest differed, or a review, tag or tree check refused |
| `2` | The run could not start or a step could not run |
| `3` | The checks before the tag passed and the run waits for the review (not a failure; the package manager then also prints `ELIFECYCLE`, which can be ignored) |

## Steps

| # | Step | Command | Expected |
|---|---|---|---|
| 1 | Tree checks | `pnpm install --frozen-lockfile` then `pnpm check:licences` (the runner runs both) | exit 0 |
| 2 | Pack | the runner packs with the same packer as `pnpm pack:package` and records the SHA-256 of the tarball | exit 0, one tarball |
| 3 | History scan | the runner makes a local mirror that holds only the candidate branch and runs the private history scan with its library profile on the commit to be tagged. This is the rehearsal's stand-in: a real release scans a fresh `git clone --mirror` of what is public (remote-only refs count, local-only refs do not) | exit 0; it reports the commit, not the tarball digest |
| 4 | Archive check | the runner runs the private archive check on the tarball with its SHA-256 | exit 0; the SHA-256 it printed is recorded and must equal the one in step 2 |
| 5 | Licence archive check | the runner runs `pnpm check:licences --archive <tarball>` | exit 0; the SHA-256 it inspected is recorded in `record.json` and must equal the one in step 2 |
| 6 | Review pause | the runner exits `3` and saves the verified tarball and commit | exit 3 (the package manager then also prints `ELIFECYCLE`; ignore it) |
| 7 | Read the tarball | list the members (`tar -tzf <tarball>`) and read the packing inputs (`dist`, `schemas`, the documents) for a renamed copy of plain JavaScript or CSS from an excepted package (the packages in `config/licence-exceptions.txt`), which no check can detect (for each `.js` or `.css` file in the tarball outside `dist`, and each `dist` file, confirm there is a matching source file in the package; `NOTICE` legitimately names excepted packages, so a search for their names will find it there); write the review file | the review file says `clean` |
| 8 | Local tag, tag scan, delete | `resume` creates a disposable annotated tag on the commit, runs the private tag scan on it and deletes it | exit 0, no tag left |
| 9 | Empty-workspace install | `pnpm check:install --artifact <package name>@<version>=<sha256>=<tarball> --kit-lockfile pnpm-lock.yaml --suite <package name>` with the same tarball and SHA-256 | exit 0; no `@neburyx/*` package; the suite passes from the installed tarball. Sibling ranges are exact, `^`, `~` or `*`; other forms are refused |
| 10 | Evidence | by hand (below) | the three results are recorded |

Before the first run, create the branch the runner scans at the commit to be released (for example `git branch -f rehearsal-candidate HEAD`; the name must be new) and keep the tree clean. The packed `package.json` drops `private`; that is expected. Run the runner:

```bash
pnpm release:rehearse run --hooks <private hooks folder> --package packages/contracts --schemas schemas \
  --candidate-ref <branch at the commit> --tag <disposable tag name> --state <folder outside the repository>
```

Write the review file anywhere outside the repository (`reader` is free text, `date` is an ISO date, `result` is `clean` only if step 7 found nothing; the digest is the one in the record):

```json
{ "result": "clean", "sha256": "<the SHA-256>", "reader": "<name>", "date": "<ISO date>" }
```

Continue it:

```bash
pnpm release:rehearse resume --state <the same folder> --review <review file>
```

A tarball that changes after it was hashed, a review for another digest, a tag name that already exists, a dirty tree or a branch that is not at the
commit stops the run before the tag exists. The run never pushes, never updates a remote and never publishes.

The tarball path and its SHA-256 are in `state.json` in the state folder, and each step's exit code is in `record.json`; step 9 uses exactly those values: `--artifact <package name>@<version>=<sha256>=<tarball path>`, with the package name and version from `state.json` too. The runner prints the SHA-256 at the archive check; the pack and licence archive digests are read from `record.json`.

### Evidence (step 10)

At the source revision (`<name>` is the package folder, for example `contracts`): `pnpm exec vitest run packages/<name>/src/documentation.test.ts packages/<name>/src/package-boundary.test.ts` (the documented API and the
boundary test pass). From the installed tarball: the contract suite of step 9. Record all three.

## A real release

A real release takes every package through the same steps, with three differences from a rehearsal: the tag is kept, its history scan runs on a fresh mirror of what
is public, and each tarball is installed from the probe of its package. Nothing here pushes a tag or a branch or publishes a package: the tags and the tarballs stay on
this machine, in folders outside the repository, until their owner decides otherwise.

1. **Version and changelog.** Each package has its version in `package.json` and a `## <version> - <date>` entry in its `CHANGELOG.md`, with nothing left under `## Unreleased`; both
   are in the commit that is released, so every tarball is built from the commit that is tagged. Right before that commit, set the date of each release heading to the commit's own date and check it after committing with `git log -1 --format=%ad --date=short`; if the dates differ, fix the commit before anything is tagged. Run `pnpm install --frozen-lockfile` and `pnpm check` on that commit. It is pushed and its
   hosted run is green before the tags are cut.
2. **History scan of what is public.** In a folder outside the repository run `git clone --mirror <the remote that holds the commit> <folder>` and run the private history scan with its
   library profile on that mirror at the commit (remote-only refs count there; the runner's local mirror, which holds only the candidate branch, is the rehearsal's stand-in). Record the exit code beside the runner's.
3. **Order.** Pack, scan and tag in dependency order: `contracts`, `llm-runtime`, `screening`, `evals`, `grounded-answers`, `graph-analysis`, `llm-providers`, `agent-kit`. The packer writes each
   sibling dependency as that sibling's exact version, so a package's tarball names the versions released before it.
4. **Per package**, with a neutral tag message (`<package> <version>`), the tag name `<folder>-v<version>` and a state folder of its own outside the repository (`contracts` also takes `--schemas schemas`):

   ```bash
   pnpm release:rehearse run --hooks <private hooks folder> --package packages/<folder> \
     --candidate-ref <branch at the commit> --tag <folder>-v<version> --tag-message "<package> <version>" --keep-tag --state <folder outside the repository>
   ```

   Read the tarball as in step 7 above, write the review file, then `pnpm release:rehearse resume --state <the same folder> --review <review file> --keep-tag --tag-message "<package> <version>"`
   (`resume` refuses a message or flag that differs from the one `run` stored). The tag is kept when the tag scan passes and deleted when it fails; the record has a `tag-kept` step with the tag object.
5. **Install check per package**, from every sibling tarball it needs and its own probe: `pnpm check:install --with-optional-peers --kit-lockfile pnpm-lock.yaml --probe tools/release/probes/<folder>.mjs --artifact <name>@<version>=<sha256>=<tarball> ...`
   (`llm-providers` needs `contracts` and `llm-runtime`; `agent-kit` needs `contracts`, `graph-analysis`, `llm-runtime` and `screening`; the others need `contracts`). Exit 0, and no `@neburyx/*` package is resolved.
6. **Record** as in the table below, in the private plan: no tarball, state folder or scratch path is committed.

## Record

Keep one record per artifact (kept with the private plan, never in this repository):

| Field | Value |
|---|---|
| Package and version | |
| Source commit | |
| Local `pnpm install --frozen-lockfile` and `pnpm check` on that commit | pass or fail |
| Hosted CI run for that commit | a link, or `pending` |
| Tarball name | |
| SHA-256 | |
| Each step's exit code | from the runner's record |
| Review file | reader and date |
| Install check | exit code |
| Evidence | documented API, contract suite, boundary test |

A passing local frozen install and `pnpm check` on the recorded commit satisfy the CI evidence while the hosted result is pending. Closing a real release needs
the hosted run to be green.

## Draft release notes

```markdown
# <package> <version>

- Source commit: <commit>
- CI: <link, or pending>
- Tarball: <name>
- SHA-256: <the SHA-256 the archive check verified and the installed tarball has>

## Changes

<the changelog entry>
```

The SHA-256 in the notes is the one of the tarball that was scanned and installed.
