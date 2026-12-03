# @neburyx-kit/graph-fixtures

The generator of the small, synthetic graph projections that the kit's graph suites and examples run on. A seed gives a set of fixture cases; each case holds a projection of the
`@neburyx-kit/contracts` shape and, beside it, the answer the scenario was built to have. It is a private workspace tool: it is never packed or released, and a package that ships
a suite for forks must not import it. Its code opens no connection, reads no file and reads no environment variable, clock or random source. Versions and the changelog follow
[versioning and changelogs](../../docs/versioning.md).

```ts
import { generate, serializeFixtureSet } from '@neburyx-kit/graph-fixtures';

const set = generate(42); // a whole number from 0 to 4294967295
for (const entry of set.cases) check(entry.projection, entry.expected);
const bytes = serializeFixtureSet(set); // the same seed always gives the same bytes
```

## What a case is

A case is `{ name, summary, projection, expected }`. The `projection` is complete: it passes `parseProjection` and `schemas/projection.schema.json`. The `expected` answer is written from
the scenario's own parameters (how many legs, which state, how many members), never read back from the projection beside it. A field a case has nothing to say about is absent.

| Case | What it holds |
|---|---|
| `shared-identifiers` | Actors that share one identifier node, actors that share one present value across different identifier nodes, and one that shares nothing |
| `intermediary-complete` | An intermediary read with both authorized legs: one link holding the intermediary and its two legs (three references) |
| `intermediary-leg-missing`, `intermediary-leg-masked`, `intermediary-leg-unauthorized`, `intermediary-page-partial` | An intermediary that cannot become a link: no link, one incomplete link with that reason, counted as skipped |
| `intermediary-combined` | One page with one complete link and one intermediary for each reason |
| `masked-values` | Identifier values that are masked, unavailable or present, on nodes and on one edge |
| `fields` | A derived edge, an undirected edge, parallel stored edges, a validity period, an observation period and one unmapped node |
| `centrality-ring`, `centrality-chain`, `centrality-mixed` | A ring and a chain of a drawn size, and six nodes with parallel, reciprocal, undirected and self-loop edges and one node with no edge; in `centralityCases`, with their degree, betweenness and PageRank answers |
| `centrality-layers` | A source, 1100 layers of two nodes each linked to both nodes of the next, and a sink; in `centralityCases`, with its betweenness answer |
| `centrality-dangling` | A chain of three nodes whose last node has no outgoing edge, and a drawn number of nodes with no edge; in `centralityCases`, with its PageRank answers |
| `centrality-star` | A hub and a drawn number of leaves, some pointing at it and some pointed at by it; in `centralityCases`, with its degree, betweenness and PageRank answers |
| `community-cliques` | Two cliques of a drawn size joined by one bridge edge; in `communityCases`, with its two groups and the modularity of that partition |
| `community-mixed` | Parallel, reciprocal and mixed-direction edges, a self-loop and a node with no edge, where the number of edges between two nodes decides the partition; in `communityCases`, with its two groups, its singleton and its modularity |
| `community-sizes` | Three cliques of different sizes in a chain joined by single bridge edges; in `communityCases`, with its three groups largest first and their modularity |
| `aggregates` | Five folded edges: members all read, partly read and not read, with exact, estimated and unknown member counts |
| `partial-page` | A page of a larger read: exact within the page, a lower-bound remainder, some remainders uncounted |

Every reference carries the one source id `fixture-source`. Roles are `actor`, `identifier` and `value-link`. A case's coverage follows the contract's rule: its retrieved count is the sum of
a stored edge as 1, an aggregate as its member count, a `via` link as its two legs and a derived edge as 0, and it is exact only when every term is exact, a lower bound when a term is,
and unknown when a term is estimated or unknown. An incomplete link adds nothing to it, and a leg that was read for an incomplete link is not counted in it either; what its missing legs hold is counted in `notRetrieved`, which is an exact 0 only when the
scenario has nothing beyond what was read.

## Seeds, determinism and the case list

A seed is a whole number from 0 to 4294967295; anything else is a `RangeError`. Each case draws from its own sequence, derived from the seed and the case's name, so adding a case never
changes another case's bytes. `generate(seed, cases)` takes the list of cases to build; the default list is `defaultCases`, in sorted name order. A case is `{ name, build(rng) }`. A name that is
empty or already in the list is refused with a `CaseListError`. Nothing is shared between calls.

## Exports

| Export | What it is |
|---|---|
| `generate` | `generate(seed, cases = defaultCases)`: builds one set of fixture cases from a seed |
| `serializeFixtureSet` | The canonical text of a set: keys in a fixed order and no whitespace, so equal sets are equal bytes |
| `defaultCases` | The default list of case builders, in sorted name order |
| `centralityCases` | The cases with known centrality answers, a list of their own (the default set does not change); `generate(seed, centralityCases)` builds them |
| `communityCases` | The cases with known community answers, a list of their own (the default set does not change); `generate(seed, communityCases)` builds them |
| `CaseListError` | The error for a case list with an empty or a repeated name; its `code` is `empty-name` or `duplicate-name` |
| `createRng` | The seeded generator a case builder draws from: `upTo`, `between` and `hex` |
| `MAX_SEED` | The largest seed, 4294967295 |
| `SOURCE_ID` | The one source id every reference in a case carries |
| `CaseBuilder` | A named builder of one case, given its own `Rng` |
| `CaseListCode` | The codes of a `CaseListError` |
| `CentralityAnswer` | What one centrality measure gives on a case under named settings: every node of the case, in rank order |
| `CommunityAnswer` | The communities a case is built to have: the members of each, largest first, the nodes in none and the modularity of that partition |
| `CentralityRow` | One node of a centrality answer: its stable ID, score and, for degree, the in, out, undirected and total counts |
| `Expected` | The answer a case was built to have |
| `FixtureCase` | One case: name, summary, projection and expected answer |
| `FixtureSet` | A seed and its cases |
| `Rng` | The shape `createRng` returns |
| `SharedGroup` | One group of actors that share an identifier |
| `SkipReason` | The reasons an intermediary is skipped: `leg-missing`, `leg-masked`, `leg-unauthorized`, `page-partial` |
