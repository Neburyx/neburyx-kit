import { CENTRALITY_ALGORITHMS, createAlgorithmRegistry, createAnalysisRunner, fanInOut, fanInOutWindowed, findCycles, louvainCommunities, pathsBetween, rapidMovement, sharedIdentifiers, type AnalysisRunner } from '@neburyx-kit/graph-analysis';

/** The runner every demo uses: the runner's own defaults and ceilings, so the limits a report shows are the shipped ones. */
export function createDemoRunner(): AnalysisRunner {
  const registry = createAlgorithmRegistry([sharedIdentifiers, fanInOut, fanInOutWindowed, findCycles, rapidMovement, pathsBetween, louvainCommunities, ...CENTRALITY_ALGORITHMS]);
  return createAnalysisRunner({ registry });
}
