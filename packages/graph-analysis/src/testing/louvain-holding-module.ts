import { BroadcastChannel } from 'node:worker_threads';
import { louvainBody } from '../louvain-module.ts';
import { defineSynchronous } from '../synchronous.ts';

export const HEARTBEAT_CHANNEL = 'louvain-holding-heartbeat';

/** Runs the real Louvain body on the input, then holds the thread and posts a heartbeat every 20 ms, so that a test can see when the worker is gone. */
export const louvainHolding = defineSynchronous((input, settings, context) => {
  louvainBody(input, settings, context);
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
