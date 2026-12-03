import type { SynchronousAlgorithm } from '../algorithm.ts';

const SAMPLE_MODULE = new URL('./sample-sync-module.ts', import.meta.url).href;

/** A sample synchronous algorithm: the function `exportName` of the sample module, run in a worker thread. */
export function createSyncSample(exportName: string, name = 'sample_sync'): SynchronousAlgorithm {
  return {
    kind: 'synchronous',
    name,
    version: '1.0.0',
    settingsSchema: { type: 'object', properties: { minDegree: { type: 'integer', minimum: 1 }, ms: { type: 'number', minimum: 0 }, batches: { type: 'integer', minimum: 0 }, usable: { type: 'boolean' } }, additionalProperties: false },
    module: { url: SAMPLE_MODULE, exportName },
  };
}
