import type { CooperativeAlgorithm } from './algorithm.ts';
import { betweennessCentrality } from './betweenness.ts';
import { degreeCentrality } from './degree.ts';
import { pagerank } from './pagerank.ts';

/** The three centrality measures, in this order, for a registry. */
export const CENTRALITY_ALGORITHMS: readonly CooperativeAlgorithm[] = [degreeCentrality, betweennessCentrality, pagerank];
