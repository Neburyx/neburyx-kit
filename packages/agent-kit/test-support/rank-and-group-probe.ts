import { BroadcastChannel } from 'node:worker_threads';
import { defineSynchronous, type SynchronousAlgorithm } from '@neburyx-kit/graph-analysis';

export const HEARTBEAT_CHANNEL = 'rank-and-group-probe-heartbeat';

/** Holds the worker thread for good and posts a heartbeat every 20 ms, so that a test can see when the thread is gone. */
export const holdingProbe = defineSynchronous(() => {
  const channel = new BroadcastChannel(HEARTBEAT_CHANNEL);
  let last = 0;
  for (;;) {
    const now = performance.now();
    if (now - last >= 20) {
      channel.postMessage('alive');
      last = now;
    }
  }
});

/** A test-only algorithm that never answers, to register under the name and version of the algorithm it stands in for. Not exported from `./testing`, and not packed. */
export function holdingProbeAlgorithm(name: string, version: string): SynchronousAlgorithm {
  return {
    kind: 'synchronous',
    name,
    version,
    settingsSchema: { type: 'object', properties: { seed: { type: 'integer' }, resolution: { type: 'number' } }, additionalProperties: false },
    module: { url: new URL('./rank-and-group-probe.ts', import.meta.url).href, exportName: 'holdingProbe' },
  };
}
