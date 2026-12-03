import { parentPort, workerData } from 'node:worker_threads';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

async function main(): Promise<void> {
  if (parentPort === null || !isRecord(workerData) || typeof workerData['module'] !== 'string' || typeof workerData['exportName'] !== 'string') throw new Error('the analysis worker was started without an algorithm');
  const loaded: unknown = await import(workerData['module']);
  const run = isRecord(loaded) ? loaded[workerData['exportName']] : undefined;
  if (typeof run !== 'function') throw new Error('the analysis worker found no algorithm');
  parentPort.postMessage({ type: 'started' });
  const value: unknown = run(workerData['input']);
  parentPort.postMessage({ type: 'done', value });
}

await main();
