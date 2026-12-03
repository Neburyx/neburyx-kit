/* eslint-disable no-console -- the recorder replaces the console methods to count what a turn logs */
import { awaitAllCallbacks } from '@langchain/core/callbacks/promises';
import { resetTracingGuardForTest, restoreEnvironmentForTest, restoreGuardForTest, setEnvironmentForTest, snapshotEnvironmentForTest, snapshotGuardForTest } from '../framework-guard.ts';

/** What one turn sent out and wrote down. */
export interface EgressRecord<T> {
  /** What `turn` returned. */
  readonly result: T;
  /** Every request made through `fetch`, `http.request` or `https.request`, as the URL asked for. */
  readonly requests: readonly string[];
  /** Every line written through the console, and every write to the process's standard output and error streams, as text. */
  readonly logged: readonly string[];
}

export interface EgressOptions<T> {
  /** The tracing and verbose variables to set before the turn, as an operator's environment would hold them. */
  readonly variables: Readonly<Record<string, string>>;
  /** Called after the guard's first run: the host's own setting, if it has one, is applied here. */
  readonly apply?: () => void;
  /** The complete tool turn, run on an in-memory stub model. */
  readonly turn: () => Promise<T>;
  /** When the variables are set: before `apply` (the operator's start) or after it (set later, before the turn). Default `before`. */
  readonly when?: 'before' | 'after';
}

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const DOORS = ['request', 'get'] as const;

const urlOf = (input: unknown): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return typeof input === 'object' && input !== null ? JSON.stringify(input) : 'unknown';
};

/**
 * Runs one tool turn with the tracing variables set and records every request and every logged line, so a host can assert both are empty. Nothing is sent: `fetch` answers an empty reply and the `request` and
 * `get` functions of `http` and `https` refuse. The function, the console, the stream writes, those modules, the tracing variables and the guard's own state are restored afterwards.
 */
export async function runNoTracingEgressTurn<T>(options: EgressOptions<T>): Promise<EgressRecord<T>> {
  const requests: string[] = [];
  const logged: string[] = [];
  const savedFetch = globalThis.fetch;
  const savedConsole = new Map(CONSOLE_METHODS.map((name) => [name, console[name]]));
  const modules = (['node:http', 'node:https'] as const).map((name) => process.getBuiltinModule(name));
  const restorers = modules.flatMap((module) => DOORS.map((door) => ((original) => () => void (module[door] = original))(module[door])));
  const savedEnvironment = snapshotEnvironmentForTest();
  const savedGuard = snapshotGuardForTest();
  const savedWrites = { stdout: process.stdout.write, stderr: process.stderr.write };
  resetTracingGuardForTest();
  try {
    globalThis.fetch = (input) => {
      requests.push(urlOf(input));
      return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    };
    for (const name of CONSOLE_METHODS) console[name] = (...args: unknown[]) => void logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
    for (const stream of ['stdout', 'stderr'] as const) {
      const stub = (chunk: unknown, ...rest: unknown[]): boolean => {
        logged.push(typeof chunk === 'string' ? chunk : chunk instanceof Uint8Array ? Buffer.from(chunk).toString('utf8') : String(chunk));
        const done = rest.at(-1);
        if (typeof done === 'function') done();
        return true;
      };
      process[stream].write = stub;
    }
    for (const module of modules) {
      for (const door of DOORS) {
        const refuse = (input: unknown): never => {
          requests.push(urlOf(input));
          throw new Error('no network in this test');
        };
        module[door] = refuse;
      }
    }
    if (options.when !== 'after') setEnvironmentForTest(options.variables);
    options.apply?.();
    if (options.when === 'after') setEnvironmentForTest(options.variables);
    const result = await options.turn();
    await awaitAllCallbacks();
    return { result, requests, logged };
  } finally {
    globalThis.fetch = savedFetch;
    for (const [name, method] of savedConsole) console[name] = method;
    for (const restore of restorers) restore();
    process.stdout.write = savedWrites.stdout;
    process.stderr.write = savedWrites.stderr;
    resetTracingGuardForTest();
    restoreGuardForTest(savedGuard);
    restoreEnvironmentForTest(savedEnvironment);
  }
}
