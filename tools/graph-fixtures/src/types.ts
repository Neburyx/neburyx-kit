import type { Coverage, CountLabel, Projection } from '@neburyx-kit/contracts';
import type { Rng } from './rng.ts';

export const SOURCE_ID = 'fixture-source';
export const ROLES = { actor: 'actor', identifier: 'identifier', valueLink: 'value-link' } as const;
export const SKIP_REASONS = ['leg-missing', 'leg-masked', 'leg-unauthorized', 'page-partial'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** One group of actors the scenario made share an identifier: by the node they link to, or by a present value on different nodes. */
export interface SharedGroup {
  readonly identifier: readonly string[];
  readonly value?: string;
  readonly actors: readonly string[];
}

/** One node of a centrality answer, by its stable ID in the one source; the degree buckets only for the degree measure. */
export interface CentralityRow {
  readonly node: string;
  readonly score: number;
  readonly in?: number;
  readonly out?: number;
  readonly undirected?: number;
  readonly total?: number;
}

/** What one measure gives on a case under the settings named: every node of the case, in rank order. */
export interface CentralityAnswer {
  readonly measure: 'degree' | 'betweenness' | 'pagerank';
  readonly settings: Readonly<Record<string, boolean | number | string>>;
  readonly rows: readonly CentralityRow[];
}

/**
 * The answer a scenario was built to have. Every number is written from the scenario's parameters, never read back from the projection beside it.
 * A field a case has nothing to say about is absent.
 */
/** The communities a case is built to have: the stable IDs of the members of each, largest first (equal sizes by the first ID), the nodes in none and the modularity of that partition, from the scenario's parameters. */
export interface CommunityAnswer {
  readonly groups: readonly (readonly string[])[];
  readonly singletons: number;
  readonly modularity: number;
}

export interface Expected {
  readonly coverage: Coverage;
  readonly completeLinks?: number;
  readonly referencesPerLink?: number;
  readonly skipped?: { readonly total: number; readonly byReason: Readonly<Record<SkipReason, number>> };
  readonly sharedByNode?: readonly SharedGroup[];
  readonly sharedByValue?: readonly SharedGroup[];
  readonly skippedValues?: { readonly masked: number; readonly unavailable: number };
  readonly valueCounts?: { readonly masked: number; readonly unavailable: number };
  readonly unmappedNodes?: readonly string[];
  readonly centrality?: readonly CentralityAnswer[];
  readonly communities?: CommunityAnswer;
  readonly aggregates?: readonly { readonly from: string; readonly memberData: string; readonly memberCount: CountLabel; readonly listed: number }[];
}

export interface FixtureCase {
  readonly name: string;
  readonly summary: string;
  readonly projection: Projection;
  readonly expected: Expected;
}

export interface CaseBuilder {
  readonly name: string;
  readonly build: (rng: Rng) => Omit<FixtureCase, 'name'>;
}

export interface FixtureSet {
  readonly seed: number;
  readonly cases: readonly FixtureCase[];
}
