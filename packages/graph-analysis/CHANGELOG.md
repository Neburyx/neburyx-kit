# Changelog

## Unreleased

## 0.2.0 - 2026-12-07

### Changed

- `fan_in_out_windowed` 1.1.0 counts a folded edge without complete member data by its observed span instead of leaving it out as `member-data-unavailable`: nothing when the span misses the window or the member count is exact 0, its member count when the span is wholly inside and that count is exact or a lower bound of at least one (otherwise a lower bound of one), a lower bound of one when only its first or last time is inside, and an unknown count, with an uncertain counterpart, when the span reaches past both ends of the window. A total is never split. An algorithm declares this with `foldedBySpan` beside `needsMemberData`; `withMemberData` and `expandedEdgeCount` take it as `keepFolded`.
- `fan_in_out` and `fan_in_out_windowed` 1.1.0 name each fan's certain counterparts in the payload (`counterparts`, full element references in canonical key order), beside the `counterparts` count. Both are registered at version 1.1.0 only, so a request for version 1.0.0 gets `unknown-algorithm`.

### Added

- The fault `finding-payload`: the runner refuses a finding whose payload names an element reference that is not a node of the input or a link's intermediary.
- `foldedInWindow(span, memberCount, window)`: what a folded edge adds inside a window, by the rule above.

## 0.1.3 - 2026-12-06

### Fixed

- A run's deadline counts from the call to `run`, so it covers the runner's preparation of the input as well as the algorithm. Before, a synchronous run started its deadline only when the worker was asked for, and a cooperative run only when its meter was made, so a run whose preparation was slow could finish well past its deadline. The preparation is synchronous and cannot be interrupted part-way, so the deadline is checked right after it: a run with less than a whole millisecond left is refused with `deadline` and starts no worker and no cooperative run; otherwise the worker gets what is left, in whole milliseconds. A run waiting for a worker is still refused by its timer.

## 0.1.2 - 2026-12-06

### Fixed

- The worker runner frees a worker slot, and settles the run that stopped or finished, only after its worker has exited. Before, a stopped run was settled while its worker still existed, so a queued run could start beside it and the workers alive could reach `maxWorkers` plus one. A worker that fails to terminate no longer holds its slot. A waiting run still counts its wait against its own deadline.

## 0.1.1 - 2026-12-04

### Fixed

- A value that carries the `truncated` label is never equal to any value: `valuesEqual` returns false when either side carries it, itself included, so two texts cut to a limit with the same start, or a cut text and a whole text of that start, are never equal. `context.read.value` gives none for a text cut to a limit and counts it as `unavailable-value`, so `shared_identifiers` never groups a cut text and counts it as skipped. Values with no label behave as before.

## 0.1.0 - 2026-12-03

### Added

- The algorithm `shared_identifiers` (`sharedIdentifiers`): the actors that share an identifier node, or an identifier value (a masked or unavailable value is never grouped and is counted as skipped), each group citing its edges; a run stopped at the step limit is partial, or refused when it stopped before any group, and says what was not done.
- The `rapid_movement` algorithm: nodes through which value of one unit passes within a delay, matched first in first out, units kept apart, amounts as exact decimals, an optional time window, each finding citing every edge that took part.
- The algorithm `louvain_communities` (`louvainCommunities`, with `LOUVAIN_COMMUNITIES_NAME` and `LOUVAIN_COMMUNITIES_VERSION`): communities of the undirected graph by the Louvain method with a seed, run in the bounded worker so that the deadline and a cancellation stop it; a summary finding and one finding for each community of two or more nodes, each citing its edges; refused without a partial result when a limit, the deadline or a cancellation stops it. Adds the dependencies `graphology`, `graphology-communities-louvain` and `graphology-types`, pinned exactly.
- The algorithm `paths_between` (`pathsBetween`): the simple paths between two chosen elements of a projection, shortest first, each citing its edges, within the path-length and step limits; a search cut by the path-length limit or stopped at the step limit is partial and says what was not done, and a deadline or a cancellation refuses it.
- Centrality measures: `degreeCentrality`, `betweennessCentrality` and `pagerank`, and `CENTRALITY_ALGORITHMS` to register the three; each ranks the nodes in one cited finding, charges its work in bounded batches, and is refused without a partial score when it cannot finish within its limits.
- The algorithm registry and the bounded analysis runner: an algorithm registered by name and version runs on a projection and returns one analysis result.
- Cooperative algorithms (checkpoints between batches) and synchronous algorithms (a worker thread the runner terminates), with limits, a deadline and cancellation; a run past a limit is refused or partial, never truncated silently.
- The shared result rules: skipped values and links counted, counts labelled exact, estimated, lower bound or unknown, cited evidence, deterministic results.
- Two fan-in and fan-out algorithms, `fan_in_out` and `fan_in_out_windowed`: nodes with many incoming or outgoing links, folded edges counted with the quality of their counts, an optional time window, each finding citing every counted edge.
- The `./testing` entry: a contract suite (`runAlgorithmContract`) for a built-in algorithm or a fork, the projections it runs on and a sample algorithm.
- Added the cycle finder `findCycles` (`find_cycles` 1.0.0): cycles up to a length, each once, citing its edges, optionally only those whose edge times increase; stops at the cycle, step and length limits with a partial result that says what was not done.

### Fixed

- A cooperative run that is cancelled or past its deadline is never returned as `complete` or `partial`: the stop is checked again after the progress callback of a checkpoint, so the algorithm stops at that checkpoint, and once more when the algorithm returns, so a stop that lands during its last piece of work refuses the run as `cancelled` or `deadline`. A run that finishes past its deadline is refused.
