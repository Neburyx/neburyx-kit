import { CENTRALITY_ALGORITHMS, createAlgorithmRegistry, createAnalysisRunner, fanInOutWindowed, findCycles, louvainCommunities, rapidMovement, sharedIdentifiers, type AnalysisRunner, type AnalysisRunnerOptions } from '@neburyx-kit/graph-analysis';

/** The options of the library's runner except the registry, which is fixed here. */
export type StarterAnalysisRunnerOptions = Omit<AnalysisRunnerOptions, 'registry'>;

/** Makes the runner of the four starter analysis tools: its registry holds the algorithms those tools run (the cycle finder, the three centrality measures, the Louvain communities, the windowed fan-in and fan-out, the rapid movement and the shared identifiers) and no other. */
export function createStarterAnalysisRunner(options: StarterAnalysisRunnerOptions = {}): AnalysisRunner {
  return createAnalysisRunner({ ...options, registry: createAlgorithmRegistry([findCycles, ...CENTRALITY_ALGORITHMS, louvainCommunities, fanInOutWindowed, rapidMovement, sharedIdentifiers]) });
}

export { DEFAULT_LIMITS, LIMIT_CEILINGS, DEFAULT_MAX_WORKERS } from '@neburyx-kit/graph-analysis';
export type { AnalysisRunner, LimitSettings, Limits } from '@neburyx-kit/graph-analysis';
