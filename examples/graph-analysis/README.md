# Graph analysis example

Runs the graph-analysis algorithms on small synthetic graphs and checks every result against an answer known in advance. It needs no network, no model, no keys and no files outside the repository.

```bash
pnpm --filter @neburyx-kit/example-graph-analysis start
pnpm --filter @neburyx-kit/example-graph-analysis start 7
```

The optional argument is the seed for the generated graphs: a whole number from 0 to 4294967295 (default 42). The same seed prints the same text. The run exits 0 when every check holds, 1 when one fails, and 2 when the seed is not valid.

## What each demo shows

| Demo | Shows |
|---|---|
| `shared-identifiers` | Actors that share an identifier node, and actors that share a present value across identifier nodes, against the generator's known groups |
| `masked-values` | Masked and unavailable identifier values are skipped and counted exactly, never grouped |
| `centrality` | Degree, betweenness and PageRank rankings against the generator's known rankings |
| `fan-in-out` | Nodes with many incoming or outgoing links, with and without a time window |
| `cycles` | Closed loops up to a length, with and without a rising-time rule |
| `rapid-movement` | Value that arrives and leaves a node within a short delay |
| `paths-between` | Bounded routes between two chosen nodes |
| `communities` | Louvain communities with a stated seed against the generator's known groups and modularity; a run stopped by the step limit refuses with no finding and no count |
| `limits` | Runs stopped by a limit: partial or refused, counts labelled `lowerBound` or `unknown` |

## Reading a report

Each result prints the algorithm, the settings, the limits in force (limits the example set itself are marked "set for this run"), the input coverage, the findings with their labelled counts and evidence, what was skipped or not done, the known answer, and the checks. A check line starts with `[ok]` or `[FAILED]`. A `note:` line names an analysis a demo did not run and why. The last line is `N demos, M checks, K failed`.

A count is one of `exact`, `estimated`, `lowerBound` or `unknown`. A run stopped by a limit never prints an exact count of the work it left undone.

## Layout

`src/demos/` holds one file per demo with its test. `src/built.ts` builds the small hand-made graphs for the demos the generator has no case for. `src/report.ts` formats results. `src/main.ts` runs every demo.
