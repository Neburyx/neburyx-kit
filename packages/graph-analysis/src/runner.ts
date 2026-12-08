import { isJsonValue, parseProjection, type AnalysisResult, type Completion, type JsonObject, type RefusalCode } from '@neburyx-kit/contracts';
import { performance } from 'node:perf_hooks';
import { canonicalJson } from './canonical.ts';
import { exactCount } from './counts.ts';
import { AnalysisFaultError, AnalysisRequestError } from './errors.ts';
import { checkFindings } from './findings.ts';
import { createSkipLedger, type SkippedEntry } from './ledger.ts';
import { createLimitBounds, type LimitSettings, type Limits } from './limits.ts';
import { expandedEdgeCount, withMemberData } from './member-data.ts';
import { RunStopped, createMeter } from './meter.ts';
import { parseSynchronousOutput } from './synchronous.ts';
import { createWorkerRunner } from './worker-runner.ts';
import type { Algorithm, AlgorithmOutput, AnalysisInput } from './algorithm.ts';
import { heldElements, heldReferences, prepareInput } from './prepare.ts';
import type { AlgorithmRegistry } from './registry.ts';
import { buildResult, mergeSkipped, skipEntry } from './result.ts';

export interface AnalysisRequest {
  readonly algorithm: string;
  readonly version: string;
  /** The algorithm's settings; absent means an empty object. */
  readonly settings?: unknown;
  /** The projection the host built; validated before anything runs. */
  readonly projection: unknown;
  /** Limits to set for this run; each a whole number of at least one and not above its ceiling. The others take the runner's defaults. */
  readonly limits?: unknown;
  /** Aborting it stops the run, which resolves refused with `cancelled`. */
  readonly signal?: AbortSignal;
  /** Called at each checkpoint of a cooperative algorithm, with the steps counted so far. */
  readonly onProgress?: (progress: { readonly steps: number }) => void;
}

export interface AnalysisRunner {
  run(request: AnalysisRequest): Promise<AnalysisResult>;
}

export interface AnalysisRunnerOptions {
  readonly registry: AlgorithmRegistry;
  readonly limits?: LimitSettings;
  /** Milliseconds from any fixed point; a test moves it. */
  readonly clock?: () => number;
  /** The most worker threads running synchronous algorithms at once; default one fewer than the processors, at least one. */
  readonly maxWorkers?: number;
  /** The script that loads an algorithm in a worker thread; the one of this package unless a host names another. */
  readonly workerUrl?: URL;
}

const isJsonObject = (value: unknown): value is JsonObject => isJsonValue(value) && typeof value === 'object' && value !== null && !Array.isArray(value);

function readSettings(raw: unknown): JsonObject {
  const settings = raw === undefined ? {} : raw;
  if (!isJsonObject(settings)) throw new AnalysisRequestError('invalid-settings', 'settings');
  return settings;
}

/** The result as canonical JSON: the same result always gives the same bytes, whatever order its object keys were written in. */
export const serializeAnalysisResult = (result: AnalysisResult): string => canonicalJson(result);

export function createAnalysisRunner(options: AnalysisRunnerOptions): AnalysisRunner {
  const bounds = createLimitBounds(options.limits);
  const clock = options.clock ?? ((): number => performance.now());
  const workers = createWorkerRunner({ ...(options.maxWorkers === undefined ? {} : { maxWorkers: options.maxWorkers }), ...(options.workerUrl === undefined ? {} : { workerUrl: options.workerUrl }) });

  async function execute(algorithm: Algorithm, input: AnalysisInput, settings: JsonObject, limits: Limits, request: AnalysisRequest, startedAt: number, remainingMs: number): Promise<{ readonly output: AlgorithmOutput; readonly entries: readonly SkippedEntry[] }> {
    if (algorithm.kind === 'cooperative') {
      const ledger = createSkipLedger();
      const meter = createMeter({ limits, signal: request.signal, clock, startedAt, onProgress: request.onProgress });
      const output = await algorithm.run(input, settings, { read: ledger.read, limits, step: meter.step, cycle: meter.cycle, checkpoint: meter.checkpoint });
      meter.assertRunning();
      return { output, entries: ledger.entries() };
    }
    const outcome = await workers.run({ module: algorithm.module, input: { input, settings, limits }, timeoutMs: remainingMs, signal: request.signal, onStarted: () => request.onProgress?.({ steps: 0 }) });
    if (outcome.status === 'stopped') throw new RunStopped(outcome.code);
    const output = parseSynchronousOutput(outcome.value);
    if (output === undefined) throw new AnalysisFaultError('worker-failed', 'worker.output');
    return { output, entries: output.skipped };
  }

  return {
    async run(request) {
      const startedAt = clock();
      const registered = options.registry.find(request.algorithm, request.version);
      if (registered === undefined) throw new AnalysisRequestError('unknown-algorithm', 'algorithm');
      const settings = readSettings(request.settings);
      const settingsIssue = registered.settings.firstIssuePath(settings);
      if (settingsIssue !== undefined) throw new AnalysisRequestError('invalid-settings', settingsIssue === '' ? 'settings' : `settings.${settingsIssue}`);
      const limits = bounds.resolve(request.limits);
      const parsed = parseProjection(request.projection);
      if (!parsed.ok) throw new AnalysisRequestError('invalid-projection', parsed.issues[0]?.path ?? '');
      const { algorithm } = registered;
      const parts = { algorithm: { name: algorithm.name, version: algorithm.version }, settings, limits, projection: parsed.value };
      const prepared = prepareInput(parsed.value);
      const incomplete = skipEntry('incomplete-link', prepared.incompleteLinks.length);
      const refuse = (code: RefusalCode, skipped = incomplete): AnalysisResult => buildResult({ ...parts, findings: [], skipped, completion: { status: 'refused', code } });
      if (request.signal?.aborted === true) return refuse('cancelled');
      if (prepared.nodes.length > limits.maxElements) return refuse('limit-elements');
      if (prepared.edges.length > limits.maxEdges) return refuse('limit-edges');
      const keepFolded = algorithm.foldedBySpan === true;
      if (algorithm.needsMemberData === true && expandedEdgeCount(prepared, keepFolded) > limits.maxEdges) return refuse('limit-edges');
      const { input, leftOut } = algorithm.needsMemberData === true ? withMemberData(prepared, keepFolded) : { input: prepared, leftOut: 0 };
      const counted = [...incomplete, ...skipEntry('member-data-unavailable', leftOut)];
      if (leftOut > 0 && input.edges.length === 0) return refuse('member-data-unavailable', counted);
      const remainingMs = Math.floor(limits.deadlineMs - (clock() - startedAt));
      if (remainingMs < 1) return refuse('deadline', counted);
      try {
        const { output, entries } = await execute(algorithm, input, settings, limits, request, startedAt, remainingMs);
        checkFindings(output.findings, heldReferences(input), heldElements(input));
        const stopped = output.notDone ?? [];
        stopped.forEach((entry, at) => {
          if (entry.count?.quality === 'exact') throw new AnalysisFaultError('stop-count-exact', `notDone.${at}.count`);
        });
        if (stopped.length > 0 && output.usable === false) return buildResult({ ...parts, findings: output.findings, skipped: counted, completion: { status: 'refused', code: stopped[0]?.code ?? 'limit-steps' } });
        const notDone = [...(leftOut > 0 ? [{ code: 'member-data-unavailable', count: exactCount(leftOut) }] : []), ...stopped];
        const completion: Completion = notDone.length > 0 ? { status: 'partial', notDone } : { status: 'complete' };
        return buildResult({ ...parts, findings: output.findings, skipped: mergeSkipped(counted, entries), completion });
      } catch (error) {
        if (error instanceof RunStopped) return refuse(error.code, counted);
        throw error;
      }
    },
  };
}
