# @neburyx-kit/graph-analysis

The bounded analysis runner for graph algorithms. An algorithm is registered by name and version, takes a subgraph projection built by the host and returns the one analysis result of `@neburyx-kit/contracts`. The package opens no connection and reads no file or environment variable; its input is a projection the host built and its output is data. Runtime dependency: `@neburyx-kit/contracts`. Versions and the changelog follow [versioning and changelogs](../../docs/versioning.md).

## Running an algorithm

```ts
const registry = createAlgorithmRegistry([myAlgorithm, mySynchronousAlgorithm]);
const runner = createAnalysisRunner({ registry });
const result = await runner.run({ algorithm: 'my_algorithm', version: '1.0.0', settings: { minDegree: 2 }, projection, signal });
```

`run` resolves with an `AnalysisResult` for every valid request, whatever a limit did. It throws only for a request or an algorithm that is wrong:

| Error | Raised when | Codes |
|---|---|---|
| `AnalysisRegistrationError` | a registry or runner is built with something it cannot serve | `duplicate-algorithm`, `invalid-algorithm`, `invalid-schema`, `unsupported-schema`, `invalid-limits` |
| `AnalysisRequestError` | the algorithm is unknown, the settings fail its schema, a limit is above its ceiling or malformed, or the projection fails the contract | `unknown-algorithm`, `invalid-settings`, `invalid-projection`, `invalid-limits`, `limit-above-ceiling` |
| `AnalysisFaultError` | a registered algorithm returned something the rules refuse, counts of different scopes were added, or a worker failed | `invalid-result`, `finding-count-scope`, `finding-evidence`, `finding-payload`, `stop-count-exact`, `mixed-count-scope`, `worker-failed` |

A message carries a code and a path, never a value. A name must match the contract's name pattern and a version must be a semantic version; the settings schema must stay inside the schema subset of the contracts.

## Registering an algorithm

An algorithm is **cooperative** or **synchronous**. Both are registered with a `name`, a `version`, a `settingsSchema` (a JSON Schema of `type: 'object'`) and an optional `needsMemberData`, with an optional `foldedBySpan` beside it.

**Cooperative.** `{ kind: 'cooperative', run }`. `run(input, settings, context)` is an async function. It calls `context.checkpoint()` between bounded batches of work, which yields to the event loop and throws to stop the run when it is cancelled or past its deadline (never catch that throw), and `context.step()` for each unit of work, stopping and reporting `limit-steps` when `step` returns false. The runner stops it at a checkpoint, and checks the stop once more when `run` returns: a run cancelled or past its deadline by then is refused, whatever it returned.

**Synchronous.** `{ kind: 'synchronous', module: { url, exportName } }`. The module exports a function made with `defineSynchronous(body)`; `body` is a plain function with the same context minus `checkpoint`. The runner starts a worker thread for every run of a synchronous algorithm and terminates it as soon as the deadline passes, the signal aborts, or the result is known. The module is loaded by URL, so a fork's own module works unchanged. At most `maxWorkers` run at once (default `DEFAULT_MAX_WORKERS`, one fewer than the processors and at least one); a run waiting for a worker counts the wait against its deadline. A worker's slot is freed, and the run that stopped or finished is settled, only after the worker has exited, so the workers alive never exceed `maxWorkers`.

The runner validates the projection once and hands the algorithm an `AnalysisInput`: nodes and edges in a fixed order (by canonical key), so the order the host listed them in cannot change a result. An edge carries its `multiplicity` (a folded edge's member count label, exactly one for any other). An algorithm reads a value or a time only through `context.read`, which is how a skip is counted once. An algorithm that declares `needsMemberData` gets each folded edge with complete member data replaced by its members, each an edge citing its stored reference; a folded edge with none or partial member data is left out and counted, unless the algorithm also declares `foldedBySpan`, when it is passed whole for the algorithm to count by its observed span and nothing is left out. A masked or unavailable value gives none, and so does a text cut to a limit (one that carries `truncated`: it holds only the start of the real text); an edge with no time gives none.

## What an algorithm returns

`{ findings, notDone?, usable? }`; the runner builds the rest of the result (the input coverage, the settings echo, the skipped ledger and the completion). A finding's `evidence` is a non-empty list of references that the input holds (an edge's reference, a listed member's, a link's reference or one of its legs as held on that edge). A finding that cites a reference the input lacks, or none, is the fault `finding-evidence`; the runner does not repair it. Every element reference a finding's payload names, at any depth (an object with exactly `sourceId`, `entityType` and `stableId`, all strings), must be a node of the input or the intermediary of one of its links; any other is the fault `finding-payload`. A finding's count that is `exact` with scope `source-total` is the fault `finding-count-scope`: an input can never give an exact total of the source.

## Limits

| Limit | Default | Ceiling | Checked |
|---|---|---|---|
| `maxElements` (nodes) | 2000 | 10000 | before the algorithm starts: `limit-elements` |
| `maxEdges` | 10000 | 50000 | before the algorithm starts: `limit-edges` (for an algorithm that needs member data, also the number of edges once the members of complete folded edges are listed, counted before the list is built) |
| `maxPathLength` | 4 | 8 | by the algorithm: `limit-path-length` |
| `maxCycles` | 1000 | 100000 | by the algorithm: `limit-cycles` |
| `maxSteps` | 1000000 | 50000000 | by the algorithm: `limit-steps` |
| `deadlineMs` | 5000 | 30000 | by the runner: `deadline` |

These are starting figures, not measured ones. A host changes the defaults and the ceilings with `createAnalysisRunner({ limits: { defaults, ceilings } })` (a default above its ceiling is `invalid-limits`); a request sets limits for one run with `limits`. A value above its ceiling is `AnalysisRequestError` `limit-above-ceiling` and is never clamped.

The deadline counts from the call to `run`, so it covers the runner's own preparation (reading the settings and the projection, and listing members) as well as the algorithm and any wait for a worker. That preparation is synchronous and cannot be interrupted part-way, so the runner checks the deadline right after it: when less than a whole millisecond is left, the run is refused with `deadline` and no worker or cooperative run is started; otherwise the algorithm gets only what is left, in whole milliseconds.

## The result

The result is the contract's `AnalysisResult`: the algorithm, the settings echoed as `{ algorithm, limits }` (the deadline is `limits.deadlineMs`), the input coverage, the findings, the skipped ledger and the completion.

| Completion | Meaning | Findings |
|---|---|---|
| `complete` | the algorithm finished within its limits | all of them |
| `partial` | the algorithm reached `limit-path-length`, `limit-cycles` or `limit-steps` and said its findings so far are worth returning, or an algorithm that needs member data left out folded edges that hold none (`member-data-unavailable`); `notDone` lists the codes, with a count of what was not done when it can say | those so far; the full skipped ledger |
| `refused` | nothing usable: `cancelled`, `limit-elements`, `limit-edges`, `member-data-unavailable`, the limit codes above when the algorithm says its findings are not worth returning, or `deadline` | none |

Refusals decided before the algorithm runs follow one order: `cancelled`, `limit-elements`, `limit-edges`, `member-data-unavailable` (an algorithm that needs member data on an input whose folded edges hold none), then `deadline` (preparation used the whole deadline). A refused result's `skipped` holds only what the runner counted before the algorithm started; the algorithm's own ledger is dropped, so a stop by deadline or cancellation never makes it depend on timing. Deadline and cancellation always refuse: half of a run is not a result.

## Counts and skips

Every count the runner writes is `exact` with scope `input` (or `members` for a count of folded members); coverage labels the projection brought stay as they were, a lower bound a lower bound. A count of work a limit stopped is `lowerBound` or `unknown`, never exact (an exact one is the fault `stop-count-exact`). `sumCounts(scope, parts)` never improves a quality: exact with exact is exact; a lower bound with exact or another lower bound is a lower bound; an estimate with exact or another estimate is an estimate keeping the latest `observedAt`; a lower bound with an estimate, or any unknown part, is unknown; parts of different scopes throw `mixed-count-scope`. Never invent a number.

The skipped ledger holds, by code: `masked-value`, `unavailable-value`, `incomplete-link` (a link whose legs were not all read), `missing-time` and `member-data-unavailable`. Each is a count with scope `input`. A masked or unavailable value is skipped and never compared as equal to another. A value that carries `truncated` is never equal to any value, itself included: a text cut to a limit is read as none and counted as `unavailable-value`, like a value left out over a limit. `valuesEqual` compares present values with no `truncated` label only.

## Determinism

The same projection, settings and limits give the same result, in place or in a worker. `serializeAnalysisResult(result)` writes it as canonical JSON (keys sorted, no whitespace), so equal results are equal bytes. Findings keep the order the algorithm gave them.

## The cycle finder

`findCycles` (registered as `find_cycles`, version `1.0.0`) is a cooperative algorithm that lists the cycles of a projection.

- **What a cycle is.** A closed walk over the edges of the input with no node and no edge repeated, of one edge up to the bound. A directed edge is walked from its `from` to its `to`, an undirected edge either way. A self-edge is a cycle of length 1. A cycle is its sequence of edges, so each eligible pair of distinct edges between two nodes is one cycle of length 2 (three undirected parallel edges give three; two directed edges pointing the same way give none), and a single undirected edge is not a cycle of length 2. A folded edge is one edge of a cycle, cited by its aggregate reference; the algorithm claims nothing about its members and does not declare `needsMemberData`. A complete link projected as an edge is an edge like any other; an incomplete link is not an edge and is counted by the runner.
- **Each cycle once, in a fixed order (without the time rule).** A cycle starts at its node with the smallest canonical key (a self-edge at its own node), and cycles come in the order of that key and then of the edge keys in walk order. A cycle of two or more edges whose edges are all undirected is reported in the direction whose first edge key is smaller than its last. The order the host listed the projection in changes nothing.
- **Settings.** `maxLength` (a whole number of at least 1) and `increasingTime` (a boolean); nothing else. The requested length is `maxLength`, or `maxPathLength` of the run when absent. The search goes no deeper than `maxPathLength`; a `maxLength` above it is reported as `limit-path-length` (count `unknown`, result `partial`), and a `maxLength` at or below it is only a bound.
- **The time rule (a separate search).** With `increasingTime: true` a cycle counts when some rotation of its edges has strictly increasing times: the last time of each edge is before the first time of the next (an aggregate's span is its first and last time; instants are compared as UTC instants, fractions of different lengths included). The search tries each timed edge as the earliest edge of a cycle, so a cycle is listed from its earliest edge, in the order of that starting edge's key and then of the edge keys in walk order; the node-key start and the first-edge/last-edge direction rule above do not apply. A cycle of two undirected edges is listed from the end with the smaller node key, and a self-edge is a cycle of length 1 listed once. A length of 1 searches self-edges only. An edge with no time is counted as skipped (`missing-time`, once per edge) and is in no cycle; with the rule off no time is read.
- **Finding.** `payload` is `{ length, nodes, edges }`: the element reference of each node and the reference of each edge in walk order; `evidence` is the edge references in the same order; the count `length` is exact with scope `input`.
- **Limits.** One step is counted for each edge looked at in the setup, in reading times (with the rule), as a starting edge and in the search; the run checkpoints in bounded batches throughout. One cycle is counted for each cycle listed (with the rule, each cycle that passes it). A run that lists exactly `maxCycles` cycles and meets no other stop is `complete`; the next cycle makes it `partial` with `limit-cycles` (count `lowerBound` 1). Past `maxSteps` it is `partial` with `limit-steps` (count `unknown`). When a length cut and another stop both apply, `notDone` lists both. A count of work left is never exact.
## Centrality

Three cooperative algorithms rank the nodes of a projection: `degree_centrality`, `betweenness_centrality` and `pagerank` (all version `1.0.0`). Register them together with `CENTRALITY_ALGORITHMS`:

```ts
import { CENTRALITY_ALGORITHMS, createAlgorithmRegistry, createAnalysisRunner } from '@neburyx-kit/graph-analysis';

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry(CENTRALITY_ALGORITHMS) });
const result = await runner.run({ algorithm: 'pagerank', version: '1.0.0', projection, settings: { top: 10 } });
```

Settings are validated before the run; a setting outside its range is refused with `invalid-settings`. Every setting is optional.

| Measure | Setting | Default | Range |
|---|---|---|---|
| `degree_centrality` | `rankBy` | `total` | `total`, `in` or `out` |
| | `top` | all nodes | whole number, at least 1 |
| `betweenness_centrality` | `directed` | `true` | boolean |
| | `normalized` | `false` | boolean |
| | `top` | all nodes | whole number, at least 1 |
| `pagerank` | `damping` | 0.85 | 0.01 to 0.99 |
| | `maxIterations` | 100 | 1 to 1000 |
| | `tolerance` | 1e-9 | 1e-15 to 1e-3 |
| | `directed` | `true` | boolean |
| | `top` | all nodes | whole number, at least 1 |

**How the input is read.** Only the shape of the projection is read: no value, time or amount, so no masked or unavailable value is skipped. A node is identified by its whole reference, so two nodes with the same stable ID and different entity types stay apart. Self-loops are dropped and counted nowhere. A directed edge goes from its `from` to its `to`; an undirected edge goes both ways. A folded (aggregate) edge is one edge, and a link built through an intermediary is one edge, each cited by its own reference. Parallel edges count separately for degree, and for PageRank by weight; betweenness collapses repeated arcs between the same ordered pair of nodes, and with `directed: false` collapses every edge between two nodes, in either direction, into one undirected pair. Isolated nodes take part: they are ranked with score 0 for degree and betweenness and hold their share of the mass in PageRank. With `directed: false`, every edge is read as undirected; PageRank then gives every edge an arc each way, so a pair of nodes is weighted by the number of edges between them in either direction. The host supplies one bounded projection from one authorized source; these algorithms read no source and merge nothing across sources.

**What the finding holds.** One finding holds the whole ranking: `payload.ranking` lists `node`, `rank` and `score` (degree rows also list `in`, `out`, `undirected` and `total`, each an exact count within the input), ordered by the published score, highest first, with equal scores ordered by the node's canonical key. `top` keeps the first rows. The payload also names the `measure` and the settings that shape the scores: `rankBy` for degree, `directed` and `normalized` for betweenness, and `directed`, `damping`, `maxIterations` and `tolerance` for PageRank (effective values, defaults applied), with `converged` and `iterations` for PageRank. `top` is not echoed: `ranked` below `nodes` shows it. The evidence is every counted edge (every non-self-loop edge), once each, in canonical order, and the counts are `nodes`, `edges` and `ranked`, each exact within the input. A projection with no counted edge completes with no finding.

**Betweenness.** Shortest paths are unweighted. The raw score of a node is the number of shortest paths between other pairs that pass through it, split over equal paths; the undirected raw score is halved. With `normalized: true` the score is divided by `(n - 1)(n - 2)` for a directed graph and by `(n - 1)(n - 2) / 2` for an undirected one, and a graph of fewer than three nodes scores 0. Path counts are kept as scaled numbers, so a graph with a very large number of equal shortest paths gives finite scores instead of overflowing.

**PageRank.** The scores start uniform and are updated by `score(v) = (1 - damping) / n + damping * (dangling mass / n + the sum over the arcs into v of score(u) * weight(u, v) / out-weight(u))`. The run stops when the largest change in any score is below `tolerance`, which is also checked on the last permitted iteration. If `maxIterations` is reached first, the scores of that iteration are returned with `converged: false`.

**Limits.** Every unit of work is charged to `maxSteps` before it is done, in batches of at most 256 units, with a checkpoint between batches and one after the output is built. A run that cannot be charged is refused with `limit-steps` and returns no finding and no partial scores; cancellation and the deadline are observed at the same checkpoints. The `maxPathLength` and `maxCycles` limits do not apply to these measures.

**Numbers to read with care.** Scores are rounded to 12 decimal places and ordered by the rounded value. Betweenness orders the published scores; it does not guarantee the mathematically exact order for every graph. PageRank scores of a run that did not converge are the scores of the last iteration, not the stationary scores. For any run, the published scores of the full ranking (`top` unset) sum to 1 within the rounding.

## Communities

`louvain_communities` (version `1.0.0`, exported as `louvainCommunities`, with `LOUVAIN_COMMUNITIES_NAME` and `LOUVAIN_COMMUNITIES_VERSION`) groups the nodes of a projection into communities by the Louvain method. It is a synchronous algorithm: the runner runs it in a worker thread that it stops at the deadline or when the request is cancelled, because the Louvain code it uses (the `graphology` packages, imported only by the worker module) cannot be interrupted from outside.

```ts
import { createAlgorithmRegistry, createAnalysisRunner, louvainCommunities } from '@neburyx-kit/graph-analysis';

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([louvainCommunities]) });
const result = await runner.run({ algorithm: 'louvain_communities', version: '1.0.0', projection, settings: { seed: 7 } });
```

| Setting | Default | Range |
|---|---|---|
| `seed` | `0` | whole number, 0 to 4294967295 |
| `resolution` | `1` | number, 0.1 to 10; a higher value gives more and smaller communities |
| `top` | none | whole number, at least 1; lists only that many communities (the largest first), the summary still counts all of them |

A setting outside its range is refused with `invalid-settings`.

**How the input is read.** Direction is ignored: the communities are those of the undirected graph. The weight between two nodes is the number of counted edges between them in either direction, so parallel, reciprocal and mixed-direction edges each add one; a folded edge is one edge whatever its member count, and a link through an intermediary is one edge. A self-loop is dropped. A node is its full reference (source, entity type and stable ID), so two nodes with the same stable ID and different entity types stay apart. The input is put in canonical order before the run, so the order of the projection's lists does not change the result.

**The seed.** The same projection and settings give a byte-identical result. The seed drives a small generator of this package, and it is echoed in the summary. A different seed may give a different partition: Louvain finds one good partition among several, so read a community as a good grouping and not as the only one. A partition whose communities stay the same across several seeds is the stronger one.

**What the findings hold.** The first finding is a summary: `{ measure: 'louvain', seed, resolution, modularity, communities, singletons }`, citing every counted edge once, with exact counts `nodes`, `edges`, `communities` and `singletons`. `communities` counts the communities of two or more nodes with at least one edge inside them; `singletons` counts every other node, isolated nodes included. Then one finding for each of those communities, largest first and equal sizes by the smallest member, with the payload `{ community, size, members }` (the ids are `c1`, `c2` and so on, in that order) and the edges inside the community as evidence. A projection with no counted edge returns no finding and is `complete`.

**Limits, the deadline and cancellation.** The run is charged `n + m` steps to build the graph (`n` nodes, `m` edges as given, self-loops and parallel edges included) and, when there is a counted edge, `n + m` for the run and `n + m` for building the findings. The run cannot be metered from inside, so the step limit bounds the size of the graph; the deadline is what bounds a slow run, and it stops the worker. A run stopped by the step limit, the deadline or a cancellation is `refused` with `limit-steps`, `deadline` or `cancelled`, returns no finding and no count, and leaves no worker running. A run is never partial: it returns the whole result or none.

**Numbers to read with care.** `modularity` is rounded to 12 decimal places. It measures how well the partition separates the communities, and it is not comparable between projections of different shapes. A community of two or more nodes is a statement about the links in the projection that was retrieved; a node outside every community may have links that the host did not retrieve, which the input coverage says.

## Testing entry and the contract suite

Import `@neburyx-kit/graph-analysis/testing`. `runAlgorithmContract(subject)` runs the assertions that hold for every algorithm against a `ContractSubject` (`{ algorithm, settings, valueKey?, readsTime?, needsMemberData?, foldedBySpan?, usesPathLength?, usesCycles? }`; with `foldedBySpan` a folded edge without complete member data must not be left out) and throws a `ContractFailure` naming the case and what was found. A built-in algorithm or a fork runs it from its own test:

```ts
import { runAlgorithmContract } from '@neburyx-kit/graph-analysis/testing';

it('keeps the contract', () => runAlgorithmContract({ algorithm: myAlgorithm, settings: { minDegree: 1 }, valueKey: 'k' }));
```

`algorithmContractCases(subject)` returns the cases one by one (`ContractCase`: a name and a `run`), so a fork can append its own. The suite checks a valid result, links with missing legs skipped, the same result twice, masked and unavailable values never grouped, a missing time, folded edges with and without members, the element, edge, step, path and cycle limits, refusals holding no findings, and cancellation and a deadline reached after the algorithm started. A subject whose settings do not fit its schema is reported as wrongly declared, and a limit it declares but never enforces fails.

The projections it runs on (`contractProjections`: a link through two legs, a link with one leg missing, masked or unauthorized, a partial page, folded edges with none, some or all members, folded edges only, an input with no times, a ring) are built by hand in this package. The fixture generator of the repository is **not needed**: nothing here imports it, and the package's own tests only check that the two agree.

## Paths between two elements

`pathsBetween` is a cooperative algorithm registered as `paths_between` (version `1.0.0`). Its settings are `{ from, to }`, each an element reference `{ sourceId, entityType, stableId }` with all three non-empty and no other key; an element matches only by its full reference. Settings that do not fit make `run` throw `AnalysisRequestError` `invalid-settings` before the algorithm starts.

**What a path is.** A simple path from `from` to `to`: no element twice, at least one edge. A directed edge is crossed from its `from` end to its `to` end, an undirected edge both ways. Parallel edges give separate paths. A folded edge and a link through an intermediary each count as one edge of the path's length; a folded edge cites the aggregate's reference (payload `foldedEdges` counts them), a link cites its own reference. A finding's payload is `{ nodes, length, foldedEdges }`, its evidence the path's edge references in order, its count `length` exact within the input. Findings come shortest first, then by the canonical keys of their edges.

**Limits.** `maxPathLength` bounds the edges of a path (shipped default 4, ceiling 8). Work is counted in steps: one per edge indexed, one per edge examined and, for a path found, its length. The result is `partial` when the search was cut or stopped, and says so: a branch that reaches the path-length limit and could still reach `to` without revisiting an element gives `limit-path-length` with an `unknown` count; passing `maxSteps` gives `limit-steps`, holding the whole paths found so far (possibly none). A deadline or a cancellation is `refused`, with no finding. A run that lost nothing to a limit is `complete`.

**What no finding means.** `from` equal to `to`, or a chosen element the input does not hold, gives no finding and, when the run is not refused by the runner (for example `limit-elements`), a `complete` result: no path **within the input**. The result carries the input coverage, so no finding is never read as no path in the source; and an empty `partial` or `refused` result says nothing about whether a path exists.

## Fan-in and fan-out

Two built-in cooperative algorithms find the nodes with many incoming or outgoing links. Neither is registered by default: a host passes `fanInOut` or `fanInOutWindowed` to `createAlgorithmRegistry`.

| Algorithm | Name and version | Window | Folded edges |
|---|---|---|---|
| `fanInOut` | `fan_in_out` 1.1.0 | none | counted whole, by their member count |
| `fanInOutWindowed` | `fan_in_out_windowed` 1.1.0 | `windowStart`, `windowEnd` | counted through their listed members when complete, otherwise by their observed span; it declares `needsMemberData` and `foldedBySpan` |

**Settings.** `minLinks` (a whole number from 1 to `MAX_COUNT_VALUE`, required), `direction` (`in`, `out` or `both`; absent means `both`) and `linkRole` (a non-empty string, optional). The windowed algorithm adds `windowStart` and `windowEnd` (instants; at least one is required, and a missing one leaves the window open on that side). Any other key is refused as `invalid-settings`. A pattern-valid instant that names a day that does not exist is refused as `invalid-settings` with the path of the setting.

**What counts as a link.** A directed edge that passes the role filter: with `linkRole` set, only edges of that role; without it, every directed edge, so a host passes a projection that holds only the links it wants counted. An undirected edge is never a link. For `in` an edge counts for its target, for `out` for its source. Nodes are told apart by their full element reference, so the same stable ID under two entity types is two nodes. No amount is summed.

**Findings.** One per node and direction that is a `fan` or `undetermined` (see Statuses), ordered by the node's canonical key, `in` before `out`. The payload is `{ node, direction, status, counterparts }` with `node` the full element reference and `counterparts` the full references of the distinct nodes at the other end of links that are certain, in canonical key order; a node whose only links are uncertain is never listed. The list is not cut: it is bounded by the projection's own size, at most `maxElements`, and every name in it is a node of the input (the runner refuses any other as `finding-payload`). The counts are `links` (scope `members`) and `counterparts` (scope `input`: the distinct nodes at the other end of links that are certain). The evidence is the reference of every counted edge, never shortened; a folded edge is cited by its aggregate reference. An incomplete link is never an edge or evidence; it is counted in `skipped` as `incomplete-link`.

**Folded edges, `fan_in_out`.** A single edge is one link and a folded edge is its `memberCount` unchanged; a folded edge with exact count 0 is not a link and is not cited. The `links` label is `sumCounts('members', parts)`, so it is exact only when every part is. When that sum is `unknown` (a lower bound with an estimate, an unknown part, or a sum past `MAX_COUNT_VALUE`) the label is a `lowerBound` of the exact and lower-bound parts only, capped at `MAX_COUNT_VALUE`. `counterparts` is exact unless a folded edge whose count is uncertain (unknown, an estimate, or a lower bound of 0) has an end outside the certain ones, when it is a `lowerBound`. The algorithm cannot see that a stored edge is also listed as a member of a folded edge, so the host passes a projection without such an overlap.

**Statuses.** `fan`: the label's value is at least `minLinks` (exact, lower bound or estimate). `undetermined`: the label is a `lowerBound` below `minLinks`, so uncertain counts could still make a fan; it is not a detected fan and a host shows it as a question. An exact or estimated label below `minLinks` is not reported, and an unknown count alone never gives `fan`.

**The window.** In `fan_in_out_windowed` a link counts when its own `observedAt` is not before `windowStart` and not after `windowEnd`, both inclusive, compared at full fraction precision. An edge that passes the filters and has no `observedAt` is not counted and is reported as `missing-time` once. A folded edge with complete member data counts through its listed members, each by its own time. One with partial or no member data is kept whole (`foldedBySpan`) and counted by its observed span, whose first and last times are each a real relationship (`foldedInWindow`): a span that misses the window adds nothing; a folded edge whose `memberCount` is exact 0 adds nothing wherever its span lies; a span wholly inside adds its `memberCount` when that is exact or a lower bound of at least 1, and otherwise (estimated, unknown, or a lower bound of 0) a `lowerBound` of 1, its other end a certain counterpart; a span with only its first or only its last inside adds a `lowerBound` of 1, and its other end is a certain counterpart; a span that starts before the window and ends after it adds an `unknown` count, since none of its relationships may fall inside, and its other end is uncertain. A total is never split across the window. A folded edge with no first or no last time is not counted and is reported as `missing-time`. No folded edge is left out as `member-data-unavailable`. A reversed window reads no time and gives no findings; the runner's completion and skips stand. A reference that is both a stored edge and a listed member counts once, the stored edge supplying the facts. The window is a second algorithm because member data is declared per algorithm: a run of `fan_in_out` never needs it.

**Limits.** The first pass takes one step per edge; the second finalizes each node that has at least one link in batches of at most 1,024 links, each with a step count and a checkpoint. A stop in the first pass refuses the run with `limit-steps`; a stop in the second returns the findings of the nodes finished, `partial`, with a `lowerBound` of the nodes with links not yet examined.
## Shared identifiers

`sharedIdentifiers` is a cooperative algorithm registered as `shared_identifiers` (version `1.0.0`). Its settings are `{ actorRole, identifierRole, valueKey? }`: the roles are non-empty strings, the roles the host gave its nodes (a node holds a role through its `role`); `valueKey` is an optional non-empty string. Any other key is refused with `invalid-settings`. An edge counts when one end has `identifierRole` and the other `actorRole`, whatever its direction; an edge from a node to itself is ignored. A folded edge is cited as its aggregate.

**Two bases.** *By node:* an identifier node joined to two or more distinct actors is one finding. *By value* (only with `valueKey`): identifier nodes that hold the same present value (same class and same canonical text) form one finding when the actors joined to them number two or more; the finding lists every such identifier node that has an actor, and all of those actors. The two bases give separate findings. A finding's payload is `{ basis: 'node' | 'value', identifiers, actors, value? }`, each list in canonical key order; its evidence is the reference of every edge between its actors and its identifier nodes, once each; its counts `actors` and `identifiers` are exact within the input. Node findings come first, by the canonical key of the identifier node; then value findings by value text, then data class, then the first identifier node. A masked or unavailable value is never grouped: the runner counts each skipped node once as `masked-value` or `unavailable-value`. A text cut to a limit is never grouped either, not with another cut text of the same start and not with a whole text of that start, and is counted as `unavailable-value`.

**Limits.** Work is counted in steps: one per edge indexed; then, with `valueKey`, one per identifier node read for its value (all of them, before any finding, so a partial result carries the whole skipped count); then one per identifier node examined and one per node finding; then one per value finding. A finding is emitted whole or not at all. A stop before any finding is `refused` with `limit-steps`; a stop after at least one finding is `partial` with `limit-steps`, an `unknown` count and the findings so far. A deadline or a cancellation is `refused`. Writing the lists of a large finding yields once for every 64 entries.

**What no finding means.** No finding is no shared identifier **within the input**, never none in the source: the result carries the input coverage, and an empty `partial` or `refused` result says nothing about the source.

## Rapid movement

`rapidMovement` is a cooperative algorithm registered as `rapid_movement` 1.0.0; it declares `needsMemberData` and is registered by no default. It finds the nodes through which value of one unit passes soon after it came in.

**Settings.** `maxDelaySeconds` (a whole number from 0 to `MAX_DELAY_SECONDS`, one year; required), `windowStart` and `windowEnd` (instants; at least one, and a missing one leaves the window open on that side), `minAmount` (optional, an amount `{ value, unit }`: a finding of that unit whose moved amount is below it is not reported, and other units are not affected, nothing is converted) and `linkRole` (a non-empty string, optional). Any other key is refused as `invalid-settings`. A pattern-valid instant that names a day that does not exist is refused as `invalid-settings` with the path of the setting, before any edge is read.

**What takes part.** A directed edge with an `amount` and two different endpoints that passes the role filter (with no `linkRole`, every such edge, whatever its role). An edge with no amount is not a value movement and is neither read nor counted, so a host passes value-carrying links; an undirected edge and an edge from a node to itself take no part. An edge that takes part and has no `observedAt` is not counted and is reported as `missing-time` once. Time is read from the edge itself, never from the extremes of a folded edge, and must lie inside the window, both bounds inclusive at full fraction precision. A reversed window reads no time and gives no findings; the runner's completion and skips stand.

**The matching.** Per node and per unit, inflows (edges into the node) and outflows (edges out of it) are each ordered by time, then canonical key. Each outflow takes, first in first out, from the inflows that came in at or before its time and not more than `maxDelaySeconds` earlier, up to its own amount; no inflow is used twice. The sum taken is the moved amount of that node and unit. Instants are compared as whole nanoseconds (never rounded) and amounts as exact decimals, written in the canonical amount form; units are matched and reported on their own and never converted or added across.

**Findings.** One per node and unit with a positive moved amount (and at least `minAmount` for its unit), ordered by canonical node key, then unit. The payload is `{ node, unit, moved }` with `node` the full element reference and `moved` the amount; the counts are `inLinks` and `outLinks` (the inflows and outflows that took part; exact, scope `members`); the evidence is the reference of every edge that took part, in canonical order.

**Folded edges.** A folded edge counts only through its listed members, each by its own `amount` and `observedAt`; one with partial or no member data is left out by the runner and counted as `member-data-unavailable` (the result is `partial`, or `refused` when nothing else remains). A reference that appears more than once with the same canonical key counts once, the top-level stored edge winning. The algorithm cannot see the same movement listed under two different references; the host passes a projection without such an overlap.

**Limits.** The first pass takes one step per edge; the second matches each node and unit in batches of at most 1,024 inflows or outflows visited, each with a step count and a checkpoint. A stop in the first pass refuses the run with `limit-steps`; a stop in the second returns the findings of the nodes finished, `partial`, with a `lowerBound` of the groups not yet examined.

## API reference

| Export | What it is for |
|---|---|
| `DEFAULT_LIMITS` | The default limits of a run |
| `LIMIT_CEILINGS` | The ceilings no request can pass |
| `LIMIT_NAMES` | The six limit names |
| `createLimitBounds` | Fixes the defaults and ceilings; `resolve` gives the effective limits of a request |
| `Limits` | The six limits, each a whole number |
| `LimitName` | The name of one limit |
| `LimitBounds` | The defaults, the ceilings and `resolve` |
| `LimitSettings` | The defaults and ceilings a host may change |
| `AnalysisRegistrationError` | A registry or runner built with something it cannot serve |
| `AnalysisRequestError` | A request the runner refuses to start |
| `AnalysisFaultError` | A result the rules refuse, or a worker that failed |
| `RegistrationErrorCode` | The codes of `AnalysisRegistrationError` |
| `RequestErrorCode` | The codes of `AnalysisRequestError` |
| `FaultErrorCode` | The codes of `AnalysisFaultError` |
| `createAlgorithmRegistry` | Registers algorithms by name and version and checks them |
| `AlgorithmRegistry` | `find(name, version)` |
| `RegisteredAlgorithm` | An algorithm with its compiled settings schema |
| `createAnalysisRunner` | Makes the runner for a registry |
| `AnalysisRunnerOptions` | The registry, limits, clock, `maxWorkers` and worker script of a runner |
| `AnalysisRunner` | `run(request)` |
| `AnalysisRequest` | The algorithm, version, settings, projection, limits, signal and progress callback of one run |
| `serializeAnalysisResult` | A result as canonical JSON |
| `Algorithm` | A cooperative or a synchronous algorithm |
| `CooperativeAlgorithm` | An async algorithm that calls the context between batches |
| `SynchronousAlgorithm` | An algorithm in a module the runner loads in a worker thread |
| `AlgorithmModule` | The URL and export name of a synchronous algorithm |
| `AlgorithmOutput` | What an algorithm returns: findings, `notDone`, `usable` |
| `AlgorithmContext` | What a cooperative algorithm reads and calls |
| `SynchronousContext` | The context of a synchronous algorithm, without the checkpoint |
| `SynchronousRequest` | What a worker is handed |
| `SynchronousOutput` | What a worker sends back |
| `AnalysisInput` | The prepared nodes, edges and incomplete links |
| `PreparedNode` | A node with its canonical key |
| `PreparedEdge` | An edge with its canonical key and multiplicity |
| `PresentValue` | A value that was read and is present |
| `TimeSpan` | The first and last time of an edge |
| `ValueOwner` | A node or an edge that holds values |
| `defineSynchronous` | Makes the function a worker calls from an algorithm's body |
| `DEFAULT_MAX_WORKERS` | The default cap on concurrent workers |
| `LIMIT_STOP_CODES` | The codes an algorithm reports when it reaches a limit |
| `LimitStopCode` | One of those codes |
| `canonicalJson` | Any JSON value as canonical text |
| `exactCount` | An exact count within a scope |
| `sumCounts` | Adds counts of one scope without improving a quality |
| `valuesEqual` | Whether two present values are equal; a masked or unavailable one, or one that carries `truncated`, never is |
| `pathsBetween` | The cooperative algorithm `paths_between`: the simple paths between two chosen elements, within the path-length and step limits |
| `FAN_IN_OUT_NAME` | The name of the unwindowed fan algorithm |
| `fanInOut` | Finds nodes with many incoming or outgoing links, folded edges counted whole |
| `fanInOutSettingsSchema` | The settings schema of `fanInOut` |
| `FAN_IN_OUT_WINDOWED_NAME` | The name of the windowed fan algorithm |
| `fanInOutWindowed` | The same, counting links seen inside a time window through their members |
| `fanInOutWindowedSettingsSchema` | The settings schema of `fanInOutWindowed` |
| `foldedInWindow` | What a folded edge without complete member data adds inside a window, from its observed span |
| `FAN_DIRECTIONS` | The directions a fan setting accepts |
| `FanDirection` | One of those directions |
| `FanSettings` | The settings the fan algorithms read |
| `FanStatus` | `fan` or `undetermined` |
| `findCycles` | The cycle finder: closed walks up to a length, each once, citing its edges |
| `FIND_CYCLES_NAME` | The name `findCycles` is registered under |
| `FIND_CYCLES_VERSION` | The version of `findCycles` |
| `FindCyclesSettings` | Its settings: `maxLength` and `increasingTime` |
| `betweennessCentrality` | The betweenness of every node over shortest paths, directed or undirected, optionally normalized, ranked in one finding that cites every counted edge |
| `pagerank` | The PageRank of every node by power iteration with damping, directed or undirected, ranked in one finding that cites every counted edge and says whether it converged |
| `CENTRALITY_ALGORITHMS` | The three centrality measures, `degreeCentrality`, `betweennessCentrality` and `pagerank`, in that order, ready for `createAlgorithmRegistry` |
| `degreeCentrality` | The degree of every node (in, out, undirected, total), ranked, in one finding that cites every counted edge |
| `sharedIdentifiers` | The cooperative algorithm `shared_identifiers`: the actors that share an identifier node or an identifier value, each group citing its edges |
| `MAX_DELAY_SECONDS` | The longest delay `rapidMovement` accepts, in seconds |
| `RAPID_MOVEMENT_NAME` | The name of the rapid movement algorithm |
| `rapidMovement` | Finds nodes through which value of one unit passes soon after it came in |
| `rapidMovementSettingsSchema` | The settings schema of `rapidMovement` |
| `LOUVAIN_COMMUNITIES_NAME` | The name `louvain_communities`, for a request |
| `LOUVAIN_COMMUNITIES_VERSION` | The version of the algorithm, `1.0.0` |
| `louvainCommunities` | The synchronous algorithm `louvain_communities`: communities of the undirected graph by Louvain with a seed, run in a worker thread, a summary finding and one finding for each community of two or more nodes |

## Testing entry reference

| Export | What it is for |
|---|---|
| `runAlgorithmContract` | Runs every case of the contract for a subject |
| `algorithmContractCases` | The cases, one by one, for a fork that adds its own |
| `ContractSubject` | The algorithm, settings and what it reads and enforces |
| `ContractCase` | One case: a name and a `run` |
| `ContractFailure` | The error that names the case that failed |
| `contractProjections` | The states every algorithm meets, built by hand |
| `ringProjection` | A ring of a given size |
| `chainProjection` | A chain of a given size |
| `denseProjection` | A dense projection of a given size |
| `valueProjection` | Nodes holding present, masked and unavailable values of a key |
| `untimedProjection` | A projection whose edges hold no time |
| `MASKED_PAIRS` | The pairs of nodes whose values must never be grouped |
| `buildProjection` | Builds a valid projection from nodes, edges, coverage and incomplete links |
| `node` | A node of the test source |
| `storedEdge` | A stored edge of the test source |
| `elementRef` | The reference of an element of the test source |
| `exactCoverage` | Exact coverage of a number of retrieved elements |
| `TEST_SOURCE` | The source ID the builders use |
| `TEST_NODE_TYPE` | The node type the builders use |
| `TEST_EDGE_TYPE` | The edge type the builders use |
| `degreeSample` | A small cooperative algorithm that finds nodes by degree, a known answer for a fork's first test |
