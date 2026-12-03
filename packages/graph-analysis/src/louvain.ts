import type { SynchronousAlgorithm } from './algorithm.ts';
import { siblingModuleUrl } from './module-url.ts';

export const LOUVAIN_COMMUNITIES_NAME = 'louvain_communities';
export const LOUVAIN_COMMUNITIES_VERSION = '1.0.0';

/**
 * Communities of the undirected graph of the input by Louvain with a seed, run in a worker thread the runner can terminate. Direction is ignored and the weight
 * between two nodes is the number of edges between them. The first finding is a summary and one finding per community of two or more nodes follows, largest first.
 */
export const louvainCommunities: SynchronousAlgorithm = {
  kind: 'synchronous',
  name: LOUVAIN_COMMUNITIES_NAME,
  version: LOUVAIN_COMMUNITIES_VERSION,
  settingsSchema: {
    type: 'object',
    properties: {
      seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
      resolution: { type: 'number', minimum: 0.1, maximum: 10 },
      top: { type: 'integer', minimum: 1 },
    },
    additionalProperties: false,
  },
  module: { url: siblingModuleUrl('louvain-module', import.meta.url).href, exportName: 'louvainCommunitiesInWorker' },
};
