import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { AnalysisFaultError } from './errors.ts';
import { siblingModuleUrl } from './module-url.ts';

/** Worker threads running algorithms at once: one fewer than the processors, so that the main thread keeps one, and at least one. */
export const DEFAULT_MAX_WORKERS = Math.max(1, availableParallelism() - 1);

/** The module a worker loads and the name of the function it calls with the one argument it is handed. */
export interface AlgorithmModule {
  readonly url: string;
  readonly exportName: string;
}

export type WorkerOutcome = { readonly status: 'done'; readonly value: unknown } | { readonly status: 'stopped'; readonly code: 'deadline' | 'cancelled' };

export interface WorkerRun {
  readonly module: AlgorithmModule;
  readonly input: unknown;
  /** The time the run may take from now, a wait for a free worker included. */
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
  /** Called once, when the worker has loaded the algorithm and is about to run it. */
  readonly onStarted?: (() => void) | undefined;
}

export interface WorkerRunner {
  run(request: WorkerRun): Promise<WorkerOutcome>;
}

export interface WorkerRunnerOptions {
  readonly maxWorkers?: number;
  /** The script that loads an algorithm in a worker thread; the one of this package unless a host names another. */
  readonly workerUrl?: URL;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * Runs an algorithm module in a worker thread on every call, so that nothing synchronous in it can hold the event loop of the main thread. A worker that is
 * late or cancelled is stopped at once and its run is `stopped`; one that fails, exits without an answer or answers with something else is a fault.
 */
export function createWorkerRunner(options: WorkerRunnerOptions = {}): WorkerRunner {
  const workerUrl = options.workerUrl ?? siblingModuleUrl('analysis-worker', import.meta.url);
  const maxWorkers = options.maxWorkers ?? DEFAULT_MAX_WORKERS;
  let running = 0;
  const waiting: (() => void)[] = [];

  return {
    run(request) {
      return new Promise((resolve, reject) => {
        if (request.signal?.aborted === true) {
          resolve({ status: 'stopped', code: 'cancelled' });
          return;
        }
        let settled = false;
        let worker: Worker | undefined;
        let queued: (() => void) | undefined;
        const finish = (settle: () => void): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          request.signal?.removeEventListener('abort', onAbort);
          if (queued !== undefined) waiting.splice(waiting.indexOf(queued), 1);
          if (worker === undefined) {
            settle();
            return;
          }
          // The slot is freed and the run settled only once the worker has exited, so live workers never exceed maxWorkers. A terminate that rejects leaves nothing more to wait for.
          const exited = worker.terminate().then(
            () => undefined,
            () => undefined,
          );
          void exited.then(() => {
            running -= 1;
            waiting.shift()?.();
            settle();
          });
        };
        const stop = (code: 'deadline' | 'cancelled'): void => finish(() => resolve({ status: 'stopped', code }));
        const fail = (): void => finish(() => reject(new AnalysisFaultError('worker-failed', 'worker')));
        const timer = setTimeout(() => stop('deadline'), request.timeoutMs);
        function onAbort(): void {
          stop('cancelled');
        }
        request.signal?.addEventListener('abort', onAbort, { once: true });
        const start = (): void => {
          queued = undefined;
          running += 1;
          worker = new Worker(workerUrl, { workerData: { module: request.module.url, exportName: request.module.exportName, input: request.input } });
          worker.on('message', (message: unknown) => {
            if (!isRecord(message)) return fail();
            if (message['type'] === 'started') return request.onStarted?.();
            if (message['type'] === 'done') return finish(() => resolve({ status: 'done', value: message['value'] }));
            return fail();
          });
          worker.once('error', fail);
          worker.once('exit', fail);
        };
        if (running < maxWorkers) start();
        else {
          queued = start;
          waiting.push(start);
        }
      });
    },
  };
}
