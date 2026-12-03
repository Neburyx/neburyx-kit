import type { AuditEvent, AuditSink, ReadResult, ToolResult } from '@neburyx-kit/contracts';

export type CallOutcome = 'ok' | 'partial' | 'refused' | 'failed' | 'denied';

const RESULT_OF: Record<CallOutcome, AuditEvent['result']> = { ok: 'success', partial: 'partial', refused: 'refused', failed: 'failed', denied: 'denied' };

export const outcomeOfTool = (result: ToolResult): CallOutcome => result.status;
export const outcomeOfRead = (result: ReadResult): CallOutcome => result.status;

export interface AuditTrailOptions {
  readonly sink: AuditSink;
  readonly actorId: string;
  readonly traceId: string;
  readonly signal: AbortSignal;
}

/**
 * The host's audit writer. Each call writes one neutral event: the name and version of the tool or operation, the outcome and, for a refusal or a failure, its stable code. Nothing the model or the source sent is
 * in an event. The event ID and the instant are made here; a host would take them from its own clock and ID source.
 */
export function createAuditTrail(options: AuditTrailOptions) {
  let count = 0;
  const write = async (kind: 'tool-call' | 'operation-call', name: string, version: string, outcome: CallOutcome, code?: string): Promise<void> => {
    count += 1;
    const event: AuditEvent = {
      eventId: `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`,
      at: new Date(Date.UTC(2026, 0, 1, 0, 0, count)).toISOString(),
      action: kind,
      actorId: options.actorId,
      traceId: options.traceId,
      result: RESULT_OF[outcome],
      detail: { kind, name, version, outcome, ...(code === undefined ? {} : { code }) },
    };
    await options.sink.record(event, options.signal);
  };
  const codeOf = (result: { readonly status: string; readonly code?: string }): string | undefined => (result.status === 'refused' || result.status === 'failed' ? result.code : undefined);
  return {
    toolCall: (name: string, version: string, result: ToolResult | { readonly status: 'denied'; readonly code: string }): Promise<void> => write('tool-call', name, version, result.status, result.status === 'denied' ? result.code : codeOf(result)),
    operationCall: (name: string, version: string, result: ReadResult): Promise<void> => write('operation-call', name, version, outcomeOfRead(result), codeOf(result)),
  };
}

/** An audit sink that keeps the events in memory, for the example and its tests. */
export function createMemorySink(): AuditSink & { readonly events: AuditEvent[] } {
  const events: AuditEvent[] = [];
  return {
    events,
    record: (event) => {
      events.push(event);
      return Promise.resolve();
    },
  };
}
