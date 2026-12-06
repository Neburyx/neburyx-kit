import { describe, expect, it, vi } from 'vitest';
import { createWorkerRunner, type WorkerOutcome } from './worker-runner.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** Every worker the runner creates and every exit, in order, and the most workers alive at one time. */
const ledger = vi.hoisted(() => ({ events: [] as string[], live: 0, peak: 0, created: 0, terminateMs: 10, rejectTerminate: false }));

vi.mock('node:worker_threads', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  class FakeWorker extends Emitter {
    readonly id: number;
    private exited = false;
    constructor(_url: URL, options: { workerData: { input: string } }) {
      super();
      ledger.created += 1;
      this.id = ledger.created;
      ledger.live += 1;
      ledger.peak = Math.max(ledger.peak, ledger.live);
      ledger.events.push(`create ${this.id}`);
      const mode = options.workerData.input;
      setImmediate(() => {
        if (this.exited) return;
        this.emit('message', { type: 'started' });
        if (mode === 'done') setImmediate(() => this.emit('message', { type: 'done', value: this.id }));
      });
    }
    terminate(): Promise<number> {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (!this.exited) {
            this.exited = true;
            ledger.live -= 1;
            ledger.events.push(`exit ${this.id}`);
          }
          if (ledger.rejectTerminate) reject(new Error('terminate failed'));
          else resolve(1);
        }, ledger.terminateMs);
      });
    }
  }
  return { Worker: FakeWorker };
});

const reset = (rejectTerminate = false): void => {
  Object.assign(ledger, { events: [], live: 0, peak: 0, created: 0, terminateMs: 10, rejectTerminate });
};
const module = { url: 'file:///unused.mjs', exportName: 'unused' };
const RUNS = 6;
const BOUND = 2;

describe('the worker slot', () => {
  it('lets a queued run start only after the worker it waits for has exited, across normal completion', async () => {
    reset();
    const runner = createWorkerRunner({ maxWorkers: BOUND });
    const outcomes = await Promise.all(Array.from({ length: RUNS }, () => runner.run({ module, input: 'done', timeoutMs: 20_000 })));
    expect(outcomes.every((outcome) => outcome.status === 'done')).toBe(true);
    expect(ledger.created).toBe(RUNS);
    expect(ledger.peak).toBe(BOUND);
    expect(ledger.live).toBe(0);
  });

  it('never has more than the bound alive when the deadline stops the workers while more runs wait', async () => {
    reset();
    const runner = createWorkerRunner({ maxWorkers: BOUND });
    const outcomes = await Promise.all(Array.from({ length: RUNS }, (_, index) => runner.run({ module, input: 'hang', timeoutMs: 150 + index * 80 })));
    expect(outcomes.every((outcome) => outcome.status === 'stopped' && outcome.code === 'deadline')).toBe(true);
    expect(ledger.created).toBe(RUNS);
    expect(ledger.peak).toBe(BOUND);
    expect(ledger.live).toBe(0);
  });

  it('never has more than the bound alive when an abort stops each worker while more runs wait', async () => {
    reset();
    const runner = createWorkerRunner({ maxWorkers: BOUND });
    const outcomes = await Promise.all(
      Array.from({ length: RUNS }, () => {
        const controller = new AbortController();
        return runner.run({ module, input: 'hang', timeoutMs: 20_000, signal: controller.signal, onStarted: () => controller.abort() });
      }),
    );
    expect(outcomes.every((outcome) => outcome.status === 'stopped' && outcome.code === 'cancelled')).toBe(true);
    expect(ledger.created).toBe(RUNS);
    expect(ledger.peak).toBe(BOUND);
    expect(ledger.live).toBe(0);
  });

  it('settles a stopped run only after its worker has exited', async () => {
    reset();
    ledger.terminateMs = 60;
    const runner = createWorkerRunner({ maxWorkers: 1 });
    const outcome = await runner.run({ module, input: 'hang', timeoutMs: 30 });
    ledger.events.push('settled');
    expect(outcome).toEqual<WorkerOutcome>({ status: 'stopped', code: 'deadline' });
    expect(ledger.events).toEqual(['create 1', 'exit 1', 'settled']);
  });

  it('stops a waiting run at its deadline without creating a worker for it, and the queue does not keep it', async () => {
    reset();
    const runner = createWorkerRunner({ maxWorkers: 1 });
    const first = runner.run({ module, input: 'hang', timeoutMs: 400 });
    const second = await runner.run({ module, input: 'done', timeoutMs: 40 });
    expect(second).toEqual({ status: 'stopped', code: 'deadline' });
    expect(ledger.created).toBe(1);
    const third = runner.run({ module, input: 'done', timeoutMs: 5_000 });
    expect(await first).toEqual({ status: 'stopped', code: 'deadline' });
    expect((await third).status).toBe('done');
    expect(ledger.created).toBe(2);
    expect(ledger.peak).toBe(1);
  });

  it('stops a waiting run that is aborted without creating a worker for it, and the queue does not keep it', async () => {
    reset();
    const runner = createWorkerRunner({ maxWorkers: 1 });
    const first = runner.run({ module, input: 'hang', timeoutMs: 400 });
    const controller = new AbortController();
    const waiting = runner.run({ module, input: 'done', timeoutMs: 5_000, signal: controller.signal });
    controller.abort();
    expect(await waiting).toEqual({ status: 'stopped', code: 'cancelled' });
    expect(ledger.created).toBe(1);
    const third = runner.run({ module, input: 'done', timeoutMs: 5_000 });
    expect(await first).toEqual({ status: 'stopped', code: 'deadline' });
    expect((await third).status).toBe('done');
    expect(ledger.created).toBe(2);
    expect(ledger.peak).toBe(1);
  });

  it('frees the slot and settles the run when terminate rejects', async () => {
    reset(true);
    const runner = createWorkerRunner({ maxWorkers: 1 });
    const outcomes = await Promise.all([runner.run({ module, input: 'hang', timeoutMs: 30 }), runner.run({ module, input: 'done', timeoutMs: 5_000 })]);
    expect(outcomes[0]).toEqual({ status: 'stopped', code: 'deadline' });
    expect(outcomes[1].status).toBe('done');
    expect(ledger.peak).toBe(1);
  });
});

