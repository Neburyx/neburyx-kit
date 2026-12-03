import { countLabelSchema, findingSchema, skippedSchema, type JsonObject } from '@neburyx-kit/contracts';
import type { AlgorithmContext, AlgorithmOutput, AnalysisInput } from './algorithm.ts';
import { LIMIT_STOP_CODES } from './algorithm.ts';
import { createCounters } from './counters.ts';
import { createSkipLedger, type SkippedEntry } from './ledger.ts';
import type { Limits } from './limits.ts';

/** What a synchronous algorithm reads in its worker: the same context as a cooperative one, without the checkpoint, since the runner stops a worker from outside. */
export type SynchronousContext = Omit<AlgorithmContext, 'checkpoint'>;

/** The one argument a worker is handed. */
export interface SynchronousRequest {
  readonly input: AnalysisInput;
  readonly settings: JsonObject;
  readonly limits: Limits;
}

/** What a worker sends back: the algorithm's output with the skips it counted. */
export interface SynchronousOutput extends AlgorithmOutput {
  readonly skipped: readonly SkippedEntry[];
}

/** Makes the function a worker calls from an algorithm's body: it builds the context, runs the body and sends back its output with the skips counted. */
export function defineSynchronous(body: (input: AnalysisInput, settings: JsonObject, context: SynchronousContext) => AlgorithmOutput): (request: SynchronousRequest) => SynchronousOutput {
  return ({ input, settings, limits }) => {
    const ledger = createSkipLedger();
    const counters = createCounters(limits);
    const output = body(input, settings, { read: ledger.read, limits, step: counters.step, cycle: counters.cycle });
    return { ...output, skipped: ledger.entries() };
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads what a worker sent back; undefined for anything that is not the output of a synchronous algorithm. */
export function parseSynchronousOutput(value: unknown): SynchronousOutput | undefined {
  if (!isRecord(value) || !Array.isArray(value['findings']) || !Array.isArray(value['skipped'])) return undefined;
  const findings = value['findings'].map((item) => findingSchema.safeParse(item));
  const skipped = value['skipped'].map((item) => skippedSchema.safeParse(item));
  if (!findings.every((item) => item.success) || !skipped.every((item) => item.success)) return undefined;
  const stopped = value['notDone'] === undefined ? [] : value['notDone'];
  if (!Array.isArray(stopped)) return undefined;
  const notDone: { code: (typeof LIMIT_STOP_CODES)[number]; count?: ReturnType<typeof countLabelSchema.parse> }[] = [];
  for (const entry of stopped) {
    const code = isRecord(entry) ? LIMIT_STOP_CODES.find((candidate) => candidate === entry['code']) : undefined;
    const count = isRecord(entry) && entry['count'] !== undefined ? countLabelSchema.safeParse(entry['count']) : undefined;
    if (code === undefined || (count !== undefined && !count.success)) return undefined;
    notDone.push(count?.success === true ? { code, count: count.data } : { code });
  }
  if (value['usable'] !== undefined && typeof value['usable'] !== 'boolean') return undefined;
  return {
    findings: findings.flatMap((item) => (item.success ? [item.data] : [])),
    skipped: skipped.flatMap((item) => (item.success ? [item.data] : [])),
    notDone,
    ...(typeof value['usable'] === 'boolean' ? { usable: value['usable'] } : {}),
  };
}
