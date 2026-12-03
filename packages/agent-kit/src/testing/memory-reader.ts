import { parseReadRequest, type ReadRequest, type ReadResult, type Reader } from '@neburyx-kit/contracts';

type Served = Extract<ReadResult, { status: 'ok' }>;
export type MemoryPage = Pick<Served, 'elements' | 'coverage' | 'data'>;
/** What an operation gives for one set of parameters: its pages in order, or a refusal or failure to return as it is. */
export type MemoryOutcome = { readonly pages: readonly MemoryPage[] } | Extract<ReadResult, { status: 'refused' | 'failed' }>;
export type MemoryOperation = (parameters: Readonly<Record<string, unknown>>) => MemoryOutcome;

export const UNREGISTERED_OPERATION_CODE = 'unregistered-operation';
export const INVALID_REQUEST_CODE = 'invalid-request';
export const INVALID_CONTINUATION_CODE = 'invalid-continuation';

export interface MemoryReader extends Reader {
  /** The requests served, in order. */
  readonly log: readonly ReadRequest[];
}

/**
 * A `Reader` that serves named operations from pages a test gives it. A request with no continuation gets the first page; a page that is not the last carries a unique continuation, good only for the
 * operation and parameters it was issued for. It rejects when the signal is aborted and refuses an operation it does not hold, a malformed request and any continuation it did not issue for that request.
 */
export function createMemoryReader(operations: Readonly<Record<string, MemoryOperation>>): MemoryReader {
  const log: ReadRequest[] = [];
  const issued = new Map<string, { readonly operation: string; readonly parameters: string; readonly index: number }>();
  return {
    log,
    read(request, signal) {
      if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('the read was aborted'));
      const parsed = parseReadRequest(request);
      if (!parsed.ok) return Promise.resolve({ status: 'refused', code: INVALID_REQUEST_CODE });
      log.push(parsed.value);
      const operation = Object.hasOwn(operations, parsed.value.operation) ? operations[parsed.value.operation] : undefined;
      if (operation === undefined) return Promise.resolve({ status: 'refused', code: UNREGISTERED_OPERATION_CODE });
      const outcome = operation(parsed.value.parameters);
      if (!('pages' in outcome)) return Promise.resolve(outcome);
      const parameters = JSON.stringify(parsed.value.parameters);
      const token = parsed.value.continuation;
      const resumed = token === undefined ? undefined : issued.get(token);
      if (token !== undefined && (resumed === undefined || resumed.operation !== parsed.value.operation || resumed.parameters !== parameters)) return Promise.resolve({ status: 'refused', code: INVALID_CONTINUATION_CODE });
      const index = resumed?.index ?? 0;
      const page = outcome.pages[index];
      if (page === undefined) return Promise.resolve({ status: 'refused', code: INVALID_CONTINUATION_CODE });
      const next = index + 1 < outcome.pages.length ? `memory-${issued.size + 1}` : undefined;
      if (next !== undefined) issued.set(next, { operation: parsed.value.operation, parameters, index: index + 1 });
      return Promise.resolve({ status: 'ok', elements: page.elements, coverage: page.coverage, ...(page.data === undefined ? {} : { data: page.data }), ...(next === undefined ? {} : { continuation: next }) });
    },
  };
}
