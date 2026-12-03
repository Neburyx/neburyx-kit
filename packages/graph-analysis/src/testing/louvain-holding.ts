import type { SynchronousAlgorithm } from '../algorithm.ts';
import { LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION } from '../louvain.ts';

/** A test-only algorithm that never answers: the Louvain body, then a held thread with a heartbeat. Not exported from `./testing`, and not packed. */
export function louvainHoldingAlgorithm(name: string = LOUVAIN_COMMUNITIES_NAME, version: string = LOUVAIN_COMMUNITIES_VERSION): SynchronousAlgorithm {
  return {
    kind: 'synchronous',
    name,
    version,
    settingsSchema: { type: 'object', properties: { seed: { type: 'integer', minimum: 0, maximum: 4294967295 }, resolution: { type: 'number', minimum: 0.1, maximum: 10 }, top: { type: 'integer', minimum: 1 } }, additionalProperties: false },
    module: { url: new URL('./louvain-holding-module.ts', import.meta.url).href, exportName: 'louvainHolding' },
  };
}
