import { LABEL_PATTERN, parseAuditEvent, type AuditEvent, type AuditSink, type ModelFailure } from '@neburyx-kit/contracts';
import { promptRecordOf, type ModelAnswer, type ModelRequest, type PromptRecord, type TextModel, type TokenUsage } from './text-model.ts';

/** Who asked and where the event goes: a model request carries none of it. */
export interface AuditedCallContext {
  readonly action: string;
  readonly actorId: string;
  readonly traceId: string;
  /** Receives this call's events instead of the default sink, so a host can add the scope it holds to the event it stores. */
  readonly sink?: AuditSink;
  /** Called with the model's answer the moment it returns, before the event is written, so a host's own record can hold the answer even when the event cannot be written. Never part of an event. */
  readonly onProviderAnswer?: (answer: ModelAnswer) => void;
}

/** Thrown when a model call could not be recorded: the answer is discarded and never carried by the error. */
export class AuditUnavailableError extends Error {
  readonly code = 'AUDIT_UNAVAILABLE';

  constructor() {
    super('the model call could not be recorded');
  }
}

export type CallOutcome =
  | { readonly kind: 'ok' | 'refused' | 'cancelled'; readonly model: string; readonly usage: TokenUsage }
  | { readonly kind: 'failed'; readonly failure: ModelFailure; readonly model: string; readonly usage: TokenUsage };

export interface CallRecorderOptions {
  readonly sink: AuditSink;
  /** The instant of an event, as the contract writes it: UTC with a trailing `Z`. */
  readonly now: () => string;
  readonly newEventId: () => string;
}

export interface CallRecorder {
  /**
   * Hands the event of one finished call to the sink; an event that cannot be built rejects with `AuditUnavailableError`.
   * `beforeWrite` receives the event's ID once the event is built and before it is handed over.
   */
  readonly record: (context: AuditedCallContext, prompt: PromptRecord, outcome: CallOutcome, beforeWrite?: (eventId: string) => void) => Promise<void>;
}

const UNKNOWN_USAGE: TokenUsage = { state: 'unknown' };
const LABEL = new RegExp(LABEL_PATTERN);
const RESULTS = { ok: 'success', refused: 'refused', cancelled: 'failed', failed: 'failed' } as const;

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

/** A count that is not a non-negative whole number is not a number: usage is then unknown, or the cache count is left out. */
function usageOf(usage: TokenUsage): TokenUsage {
  if (usage.state === 'unknown' || !isCount(usage.inputTokens) || !isCount(usage.outputTokens)) return UNKNOWN_USAGE;
  const { cacheReadTokens, cacheWriteTokens } = usage;
  return {
    state: 'known',
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    ...(cacheReadTokens !== undefined && isCount(cacheReadTokens) ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined && isCount(cacheWriteTokens) ? { cacheWriteTokens } : {}),
  };
}

export function createCallRecorder(options: CallRecorderOptions): CallRecorder {
  function eventOf(eventId: string, context: AuditedCallContext, prompt: PromptRecord, outcome: CallOutcome): AuditEvent {
    const parsed = parseAuditEvent({
      eventId,
      at: options.now(),
      action: context.action,
      actorId: context.actorId,
      traceId: context.traceId,
      result: RESULTS[outcome.kind],
      detail: {
        kind: 'model-call',
        record: { outcome: outcome.kind, model: outcome.model, prompt, usage: usageOf(outcome.usage), ...(outcome.kind === 'failed' ? { failure: outcome.failure } : {}) },
      },
    });
    if (!parsed.ok) throw new AuditUnavailableError();
    return parsed.value;
  }

  async function record(context: AuditedCallContext, prompt: PromptRecord, outcome: CallOutcome, beforeWrite?: (eventId: string) => void): Promise<void> {
    const eventId = options.newEventId();
    const event = eventOf(eventId, context, prompt, outcome);
    beforeWrite?.(eventId);
    // a sink that rejects owns its failure; the answer is not discarded
    await (context.sink ?? options.sink).record(event, new AbortController().signal).catch(() => undefined);
  }

  return { record };
}

export interface AuditedModelOptions extends CallRecorderOptions {
  readonly model: TextModel;
  /** The configured model: the one a refused, failed or cancelled call is recorded under. */
  readonly modelRef: string;
}

export interface AuditedModelCall {
  readonly modelRef: string;
  readonly call: (request: ModelRequest, context: AuditedCallContext, signal: AbortSignal) => Promise<ModelAnswer>;
  /**
   * The same call as a text model, for one context. Unlike a bare model it can reject with `AuditUnavailableError` (the event could not be built, or the answer's prompt differs from the one sent),
   * and it rethrows what the model threw after recording the failure.
   */
  readonly asProvider: (context: AuditedCallContext) => TextModel;
}

function sameRecord(left: PromptRecord, right: PromptRecord): boolean {
  return left.id === right.id && left.version === right.version && left.sha256 === right.sha256;
}

export function createAuditedModelCall(options: AuditedModelOptions): AuditedModelCall {
  const { model, modelRef } = options;
  const { record } = createCallRecorder(options);

  async function call(request: ModelRequest, context: AuditedCallContext, signal: AbortSignal): Promise<ModelAnswer> {
    // an id the event cannot hold is refused before anything is sent, so no call goes out without its event
    if (!LABEL.test(request.promptId) || !Number.isInteger(request.version) || request.version < 0) throw new RangeError('the prompt id or version cannot be recorded in the audit');
    const sent = promptRecordOf(request);
    const failed = (failure: ModelFailure, usage: TokenUsage = UNKNOWN_USAGE): CallOutcome => ({ kind: 'failed', failure, model: modelRef, usage });
    let answer: ModelAnswer;
    try {
      answer = await model.complete(request, signal);
      context.onProviderAnswer?.(answer);
    } catch (error) {
      await record(context, sent, signal.aborted ? { kind: 'cancelled', model: modelRef, usage: UNKNOWN_USAGE } : failed('provider-error'));
      throw error;
    }
    if (!sameRecord(answer.prompt, sent)) {
      await record(context, sent, failed('prompt-mismatch'));
      throw new AuditUnavailableError();
    }
    switch (answer.status) {
      case 'ok':
        await record(context, sent, { kind: 'ok', model: answer.model, usage: answer.usage });
        return answer;
      case 'refused':
        await record(context, sent, { kind: 'refused', model: modelRef, usage: answer.usage });
        return answer;
      case 'failed':
        await record(context, sent, failed(answer.code, answer.usage));
        return answer;
      default: {
        const unreachable: never = answer;
        return unreachable;
      }
    }
  }

  return { modelRef, call, asProvider: (context) => ({ complete: (request, signal) => call(request, context, signal) }) };
}
