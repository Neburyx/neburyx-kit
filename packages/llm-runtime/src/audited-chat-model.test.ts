import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { parseAuditEvent, type AuditEvent, type AuditSink } from '@neburyx-kit/contracts';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { AuditUnavailableError, createCallRecorder, type AuditedCallContext } from './audited.ts';
import { AUDITED_MODEL_NAME, AuditedModelFailure, auditChatModel, failureCodeOf, failureDetailOf, usageOf, withCacheMarkers, withoutEarlierThinking, withoutThinking, type AuditedModelHook, type CallTrace } from './audited-chat-model.ts';

const context: AuditedCallContext = { action: 'agent.turn', actorId: 'actor-1', traceId: 'trace-1' };
const FIXED_INSTANT = '2026-01-02T03:04:05Z';

function sinkOf(events: AuditEvent[]): AuditSink {
  return { record: (event) => (events.push(event), Promise.resolve()) };
}

function recorderOf(sink: AuditSink) {
  let counter = 0;
  return createCallRecorder({ sink, now: () => FIXED_INSTANT, newEventId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` });
}

const hookOf = (events: AuditEvent[], extra: Partial<AuditedModelHook> = {}): AuditedModelHook => ({ recorder: recorderOf(sinkOf(events)), context: () => context, promptId: 'agent.turn', promptVersion: 1, modelRef: 'model-a', ...extra });
const modelCall = (event: AuditEvent | undefined) => (event?.detail.kind === 'model-call' ? event.detail.record : undefined);

class UsageModel extends FakeListChatModel {
  override async _generate(): Promise<{ generations: { text: string; message: AIMessage }[] }> {
    const message = new AIMessage({ content: 'ok', usage_metadata: { input_tokens: 120, output_tokens: 7, total_tokens: 127, input_token_details: { cache_read: 100, cache_creation: 10 } } });
    return { generations: [{ text: 'ok', message }] };
  }
}

class FailingModel extends FakeListChatModel {
  private readonly failure: unknown;

  constructor(failure: unknown) {
    super({ responses: ['x'] });
    this.failure = failure;
  }

  override async _generate(): Promise<never> {
    throw this.failure;
  }
}

describe('the audited chat model name', () => {
  it('is fixed, has one colon and the prefix audited, and is the model name whatever model is wrapped', () => {
    expect(AUDITED_MODEL_NAME.split(':')).toHaveLength(2);
    expect(AUDITED_MODEL_NAME.startsWith('audited:')).toBe(true);
    const model = auditChatModel(new UsageModel({ responses: ['x'] }), hookOf([], { modelRef: 'provider:model:with-colons' }));
    expect(Reflect.get(model, 'model_name')).toBe(AUDITED_MODEL_NAME);
  });
});

describe('a call through the audited chat model', () => {
  it('records one event the contract accepts, under the configured model, with the counts the provider stated and no text', async () => {
    const events: AuditEvent[] = [];
    const model = auditChatModel(new UsageModel({ responses: ['x'] }), hookOf(events));
    const reply = await model.invoke([new SystemMessage('the fixed instructions'), new HumanMessage('a question with a value')]);
    expect(reply.content).toBe('ok');
    expect(events).toHaveLength(1);
    expect(parseAuditEvent(events[0]).ok).toBe(true);
    expect(events[0]).toMatchObject({ action: 'agent.turn', actorId: 'actor-1', traceId: 'trace-1', result: 'success' });
    expect(JSON.stringify(events[0])).not.toContain('a question with a value');
    expect(JSON.stringify(events[0])).not.toContain('the fixed instructions');
    expect(modelCall(events[0])).toMatchObject({ outcome: 'ok', model: 'model-a', prompt: { id: 'agent.turn', version: 1 }, usage: { state: 'known', inputTokens: 10, outputTokens: 7, cacheReadTokens: 100, cacheWriteTokens: 10 } });
  });

  it('records the hash of the system text only', async () => {
    const events: AuditEvent[] = [];
    await auditChatModel(new UsageModel({ responses: ['x'] }), hookOf(events)).invoke([new SystemMessage('rules'), new HumanMessage('q')]);
    await auditChatModel(new UsageModel({ responses: ['x'] }), hookOf(events)).invoke([new SystemMessage('rules'), new HumanMessage('another question')]);
    expect(modelCall(events[0])?.prompt.sha256).toBe(modelCall(events[1])?.prompt.sha256);
  });

  it('records a count the provider did not state as unknown usage, never zero', async () => {
    const events: AuditEvent[] = [];
    await auditChatModel(new FakeListChatModel({ responses: ['hello'] }), hookOf(events)).invoke([new HumanMessage('q')]);
    expect(modelCall(events[0])?.usage).toEqual({ state: 'unknown' });
  });

  it('tells the trace what was received and how the call ended', async () => {
    const seen: string[] = [];
    const trace = (): CallTrace => ({ received: (answer) => seen.push(`received ${answer.text} ${answer.model} ${answer.usage.state}`), end: (outcome) => seen.push(`end aborted=${outcome.aborted} failure=${outcome.failure === undefined}`) });
    await auditChatModel(new UsageModel({ responses: ['x'] }), hookOf([], { trace })).invoke([new HumanMessage('q')]);
    expect(seen).toEqual(['received ok model-a known', 'end aborted=false failure=true']);
  });

  it('withholds the answer, and sends nothing, when the prompt id or version cannot be recorded', async () => {
    let sent = 0;
    class Counting extends FakeListChatModel {
      override async _generate(...args: Parameters<FakeListChatModel['_generate']>): ReturnType<FakeListChatModel['_generate']> {
        sent += 1;
        return super._generate(...args);
      }
    }
    for (const hook of [{ promptId: 'not a valid prompt id !' }, { promptVersion: -1 }, { promptVersion: 1.5 }]) {
      const model = auditChatModel(new Counting({ responses: ['hello'] }), hookOf([], hook));
      await expect(model.invoke([new HumanMessage('q')])).rejects.toBeInstanceOf(AuditUnavailableError);
    }
    expect(sent).toBe(0);
  });

  it('withholds the answer when the event cannot be built', async () => {
    const events: AuditEvent[] = [];
    const unbuildable = auditChatModel(new FakeListChatModel({ responses: ['hello'] }), hookOf(events, { modelRef: 'a model name with spaces' }));
    await expect(unbuildable.invoke([new HumanMessage('q')])).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE' });
    expect(events).toEqual([]);
  });
});

describe('a call whose audit cannot be written, through the audited chat model', () => {
  const SINK_FAILURE = new Error('store down: SINK-TEXT-MARKER');
  const failingSink: AuditSink = { record: () => Promise.reject(SINK_FAILURE) };
  const failingHook = (extra: Partial<AuditedModelHook> = {}): AuditedModelHook => hookOf([], { recorder: recorderOf(failingSink), ...extra });

  it('rejects with the audit error, the sink rejection as the cause and the usage of the event, and returns no message', async () => {
    const outcome = await auditChatModel(new UsageModel({ responses: ['x'] }), failingHook()).invoke([new HumanMessage('q')]).then(
      (message) => message,
      (error: unknown) => error,
    );
    expect(outcome).toBeInstanceOf(AuditUnavailableError);
    expect(outcome).toMatchObject({ code: 'AUDIT_UNAVAILABLE', eventId: '00000000-0000-4000-8000-000000000001', usage: { state: 'known', inputTokens: 10, outputTokens: 7, cacheReadTokens: 100, cacheWriteTokens: 10 }, cause: SINK_FAILURE });
  });

  it('holds no text of the messages, the reply or the sink in its fields, its message or its serialised forms', async () => {
    const error = await auditChatModel(new FakeListChatModel({ responses: ['REPLY-MARKER'] }), failingHook()).invoke([new HumanMessage('QUESTION-MARKER')]).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AuditUnavailableError);
    if (!(error instanceof AuditUnavailableError)) return;
    expect(Object.keys(error).sort()).toEqual(['code', 'eventId', 'usage']);
    const text = [JSON.stringify(error), String(error), error.message, JSON.stringify(Object.entries(error))].join(' ');
    for (const marker of ['REPLY-MARKER', 'QUESTION-MARKER', 'SINK-TEXT-MARKER']) expect(text).not.toContain(marker);
  });

  it('rejects with the error the provider threw as the cause when the failed event cannot be written either', async () => {
    const boom = Object.assign(new Error('nope'), { status: 429 });
    await expect(auditChatModel(new FailingModel(boom), failingHook()).invoke([new HumanMessage('q')])).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE', cause: boom });
  });

  it('rejects with the error of a cancelled call as the cause when the cancelled event cannot be written either', async () => {
    const controller = new AbortController();
    const aborted = new Error('aborted');
    class Cancelling extends FakeListChatModel {
      override async _generate(): Promise<never> {
        controller.abort();
        throw aborted;
      }
    }
    await expect(auditChatModel(new Cancelling({ responses: ['x'] }), failingHook()).invoke([new HumanMessage('q')], { signal: controller.signal })).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE', cause: aborted });
  });

  it('rejects the same way through the copy that bindTools makes', async () => {
    class Bindable extends FakeListChatModel {
      override bindTools(): this {
        return this;
      }
    }
    const bound = auditChatModel(new Bindable({ responses: ['x'] }), failingHook());
    const copy = (bound as unknown as { bindTools: (tools: unknown[]) => { invoke: (messages: BaseMessage[]) => Promise<unknown> } }).bindTools([]);
    await expect(copy.invoke([new HumanMessage('q')])).rejects.toBeInstanceOf(AuditUnavailableError);
  });

  it('rejects the same way whatever the environment holds', async () => {
    for (const name of ['AUDIT_FAIL_OPEN', 'LLM_AUDIT_OPTIONAL', 'AUDIT_OPTIONAL']) vi.stubEnv(name, 'true');
    try {
      await expect(auditChatModel(new UsageModel({ responses: ['x'] }), failingHook()).invoke([new HumanMessage('q')])).rejects.toBeInstanceOf(AuditUnavailableError);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('offers no hook field that keeps an answer after a rejected write or turns the refusal off', () => {
    expectTypeOf<keyof AuditedModelHook>().toEqualTypeOf<'recorder' | 'context' | 'promptId' | 'promptVersion' | 'modelRef' | 'trace' | 'cache' | 'onFailure'>();
  });

  it('does not call trace.received before a sink that has not settled, and calls it once, then end, after it resolves', async () => {
    const seen: string[] = [];
    let release: (() => void) | undefined;
    const sink: AuditSink = { record: () => new Promise<void>((resolve) => (release = resolve)) };
    const trace = (): CallTrace => ({ received: () => seen.push('received'), end: (outcome) => seen.push(`end aborted=${outcome.aborted}`) });
    const pending = auditChatModel(new UsageModel({ responses: ['x'] }), hookOf([], { recorder: recorderOf(sink), trace })).invoke([new HumanMessage('q')]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual([]);
    release?.();
    await pending;
    expect(seen).toEqual(['received', 'end aborted=false']);
  });

  it('never calls trace.received when the sink rejects, and ends the trace once with the audit failure and no reply text', async () => {
    const received: unknown[] = [];
    const ended: unknown[] = [];
    const trace = (): CallTrace => ({ received: (answer) => received.push(answer), end: (outcome) => ended.push(outcome) });
    await expect(auditChatModel(new FakeListChatModel({ responses: ['REPLY-MARKER'] }), failingHook({ trace })).invoke([new HumanMessage('q')])).rejects.toBeInstanceOf(AuditUnavailableError);
    expect(received).toEqual([]);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ aborted: false, error: expect.any(AuditUnavailableError) as unknown, failure: { code: 'AUDIT_UNAVAILABLE', errorClass: 'AuditUnavailableError' } });
    expect(JSON.stringify(ended)).not.toContain('REPLY-MARKER');
  });

  it('tells the trace the class the error really has when something other than the sink throws while the event is written', async () => {
    const ended: unknown[] = [];
    const trace = (): CallTrace => ({ received: () => undefined, end: (outcome) => ended.push(outcome.failure) });
    const broken = hookOf([], { trace, context: () => { throw new Error('context broke'); } });
    await expect(auditChatModel(new UsageModel({ responses: ['x'] }), broken).invoke([new HumanMessage('q')])).rejects.toThrow('context broke');
    expect(ended).toEqual([{ code: 'provider-error', errorClass: 'Error' }]);
  });

  it('tells the trace of a provider failure the failure as before, and never calls received', async () => {
    const received: unknown[] = [];
    const ended: unknown[] = [];
    const trace = (): CallTrace => ({ received: (answer) => received.push(answer), end: (outcome) => ended.push(outcome.failure) });
    await expect(auditChatModel(new FailingModel(new Error('nope')), failingHook({ trace })).invoke([new HumanMessage('q')])).rejects.toBeInstanceOf(AuditUnavailableError);
    expect(received).toEqual([]);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ code: 'provider-error' });
  });
});

describe('a call that throws through the audited chat model', () => {
  it('records one failed event before it rethrows a failure with the code of the reply status', async () => {
    const events: AuditEvent[] = [];
    const model = auditChatModel(new FailingModel(Object.assign(new Error('nope'), { status: 429 })), hookOf(events));
    await expect(model.invoke([new HumanMessage('q')])).rejects.toMatchObject({ code: 'rate-limited' });
    expect(events).toHaveLength(1);
    expect(parseAuditEvent(events[0]).ok).toBe(true);
    expect(events[0]?.result).toBe('failed');
    expect(modelCall(events[0])).toMatchObject({ outcome: 'failed', failure: 'rate-limited', model: 'model-a', usage: { state: 'unknown' } });
  });

  it('gives onFailure the event ID, the class and the codes before the event is written, and no word of the message', async () => {
    const written: string[] = [];
    const sink: AuditSink = { record: (event) => (written.push(event.eventId), Promise.resolve()) };
    const order: string[] = [];
    class APIConnectionError extends Error {}
    const dropped = Object.assign(new APIConnectionError('Connection error: key sk-SECRET-VALUE'), { cause: Object.assign(new Error('read'), { code: 'ECONNRESET' }) });
    const model = auditChatModel(new FailingModel(dropped), hookOf([], { recorder: recorderOf(sink), onFailure: (failure) => order.push(`${failure.eventId} ${failure.errorClass} ${failure.errorCode ?? ''} written=${written.length}`) }));
    await expect(model.invoke([new HumanMessage('q')])).rejects.toMatchObject({ code: 'unreachable' });
    expect(order).toEqual(['00000000-0000-4000-8000-000000000001 APIConnectionError ECONNRESET written=0']);
    expect(written).toEqual(['00000000-0000-4000-8000-000000000001']);
    expect(order.join()).not.toContain('SECRET');
  });

  it('tells the trace how the call ended, with the code, the class, the error code and the type', async () => {
    const ended: unknown[] = [];
    const trace = (): CallTrace => ({ received: () => undefined, end: (outcome) => ended.push(outcome.failure) });
    const error = Object.assign(new Error('bad'), { status: 400, error: { error: { type: 'invalid_request_error' } } });
    await expect(auditChatModel(new FailingModel(error), hookOf([], { trace })).invoke([new HumanMessage('q')])).rejects.toBeInstanceOf(AuditedModelFailure);
    expect(ended).toEqual([{ code: 'provider-error', errorClass: 'Error', errorCode: '400', errorType: 'invalid_request_error' }]);
  });

  it('records a cancelled call as one cancelled event whose result is failed, and keeps the code timeout', async () => {
    const events: AuditEvent[] = [];
    const controller = new AbortController();
    controller.abort();
    const model = auditChatModel(new FailingModel(new Error('aborted')), hookOf(events));
    await expect(model.invoke([new HumanMessage('q')], { signal: controller.signal })).rejects.toMatchObject({ code: 'timeout' });
    expect(events.map((event) => event.result)).toEqual(['failed']);
    expect(modelCall(events[0])).toMatchObject({ outcome: 'cancelled' });
  });
});

describe('usage and failure mapping', () => {
  it('reads the uncached input tokens out of the total', () => {
    expect(usageOf({ input_tokens: 50, output_tokens: 5, input_token_details: { cache_read: 40 } })).toEqual({ state: 'known', inputTokens: 10, outputTokens: 5, cacheReadTokens: 40 });
    expect(usageOf(undefined)).toEqual({ state: 'unknown' });
  });

  it('is unknown when a count is not a whole non-negative number', () => {
    expect(usageOf({ input_tokens: -1, output_tokens: 5 })).toEqual({ state: 'unknown' });
    expect(usageOf({ input_tokens: 5, output_tokens: 1.5 })).toEqual({ state: 'unknown' });
  });

  it.each([
    [{ status: 401 }, false, 'rejected'],
    [{ status: 403 }, false, 'rejected'],
    [{ status: 429 }, false, 'rate-limited'],
    [{ status: 503 }, false, 'provider-error'],
    [new Error('Request timed out: timeout'), false, 'timeout'],
    [new Error('anything'), true, 'timeout'],
    [new Error('fetch failed'), false, 'unreachable'],
    [new Error('something else'), false, 'provider-error'],
  ])('maps %j to %s', (error, aborted, code) => {
    expect(failureCodeOf(error, aborted)).toBe(code);
  });

  it('describes an error by its class and its status or code, and by nothing it cannot hold as a short code', () => {
    expect(failureDetailOf(Object.assign(new Error('bad request: a long message'), { status: 400 }))).toEqual({ errorClass: 'Error', errorCode: '400' });
    expect(failureDetailOf('text')).toEqual({ errorClass: 'Error' });
    const refused = Object.assign(new Error('400 {"error":{"type":"invalid_request_error","message":"a long message that holds sk-SECRET-VALUE"}}'), { status: 400, error: { type: 'error', error: { type: 'invalid_request_error', message: 'a long message that holds sk-SECRET-VALUE' } } });
    expect(failureDetailOf(refused)).toEqual({ errorClass: 'Error', errorCode: '400', errorType: 'invalid_request_error' });
    expect(JSON.stringify(failureDetailOf(refused))).not.toContain('SECRET');
    expect(failureDetailOf(Object.assign(new Error('x'), { error: { error: { type: 'a type with spaces' } } }))).toEqual({ errorClass: 'Error' });
    expect(failureDetailOf(Object.assign(new Error('x'), { code: 'has a space and text' }))).toEqual({ errorClass: 'Error' });
  });
});

describe('the tools a model is bound to', () => {
  class Bindable extends FakeListChatModel {
    override bindTools(): ReturnType<FakeListChatModel['bindTools']> {
      return this as unknown as ReturnType<FakeListChatModel['bindTools']>;
    }
  }

  it('are told to the trace by name, sorted, with an unreadable entry as (unnamed), and none for a model bound to none', async () => {
    const seen: { tools: readonly string[]; values: string }[] = [];
    const trace = (call: { tools: readonly string[]; values: string }): CallTrace => (seen.push({ tools: call.tools, values: call.values }), { received: () => undefined, end: () => undefined });
    const model = auditChatModel(new Bindable({ responses: ['x'] }), hookOf([], { trace }));
    await model.invoke([new HumanMessage('q')]);
    const bound = model.bindTools?.([{ name: 'view', description: 'SECRET-DESCRIPTION', schema: {} }, { type: 'function', function: { name: 'answer', description: 'SECRET-DESCRIPTION' } }, { description: 'a tool with no name' }]);
    await bound?.invoke([new HumanMessage('q')]);
    expect(seen.map((entry) => entry.tools)).toEqual([[], ['(unnamed)', 'answer', 'view']]);
    expect(JSON.stringify(seen)).not.toContain('SECRET-DESCRIPTION');
  });

  it('give a bound copy that is an audited model too, which writes its own event', async () => {
    const events: AuditEvent[] = [];
    const bound = auditChatModel(new Bindable({ responses: ['x'] }), hookOf(events)).bindTools?.([{ name: 'view', schema: {}, description: 'd' }]);
    expect(Reflect.get(bound ?? {}, 'model_name')).toBe(AUDITED_MODEL_NAME);
    await bound?.invoke([new HumanMessage('q')]);
    expect(events).toHaveLength(1);
  });

  it('cannot be bound when the inner model cannot bind them', () => {
    class Plain extends FakeListChatModel {
      override bindTools = undefined as never;
    }
    expect(() => auditChatModel(new Plain({ responses: ['x'] }), hookOf([])).bindTools?.([])).toThrow('the model cannot call tools');
  });
});

describe('the cache markers of a call', () => {
  it('mark the end of the system text and the last message, with the time to live asked for, and leave the originals alone', () => {
    const original = [new SystemMessage('rules'), new HumanMessage('question'), new AIMessage('reply'), new HumanMessage('next')];
    const marked = withCacheMarkers(original, '1h');
    expect(marked[0]?.content).toEqual([{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral', ttl: '1h' } }]);
    expect(marked[1]?.content).toBe('question');
    expect(marked[3]?.content).toEqual([{ type: 'text', text: 'next', cache_control: { type: 'ephemeral', ttl: '1h' } }]);
    expect(original[0]?.content).toBe('rules');
    expect(withCacheMarkers([new SystemMessage('rules')], '5m')[0]?.content).toEqual([{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } }]);
  });

  it('reach the model only when the hook asks for caching', async () => {
    const seen: unknown[] = [];
    class Spy extends FakeListChatModel {
      override async _generate(messages: Parameters<FakeListChatModel['_generate']>[0]): Promise<{ generations: { text: string; message: AIMessage }[] }> {
        seen.push(messages.map((message) => message.content));
        return { generations: [{ text: 'ok', message: new AIMessage('ok') }] };
      }
    }
    await auditChatModel(new Spy({ responses: ['x'] }), hookOf([], { cache: { ttl: '5m' } })).invoke([new SystemMessage('rules'), new HumanMessage('q')]);
    await auditChatModel(new Spy({ responses: ['x'] }), hookOf([])).invoke([new SystemMessage('rules'), new HumanMessage('q')]);
    expect(JSON.stringify(seen[0])).toContain('cache_control');
    expect(JSON.stringify(seen[1])).not.toContain('cache_control');
  });
});

describe('the thinking blocks of a history', () => {
  const thinking = (text: string) => ({ type: 'thinking', thinking: '', signature: `sig-${text}` });

  it('keep those of the last reply and take out those of the earlier ones, in the request the model receives and in the trace', async () => {
    const seen: BaseMessage[][] = [];
    class Recording extends FakeListChatModel {
      override async _generate(messages: BaseMessage[]): Promise<{ generations: { text: string; message: AIMessage }[] }> {
        seen.push(messages);
        return { generations: [{ text: 'ok', message: new AIMessage('ok') }] };
      }
    }
    const traced: string[] = [];
    const trace = (call: { values: string }): CallTrace => (traced.push(call.values), { received: () => undefined, end: () => undefined });
    const first = new AIMessage({ content: [thinking('first'), { type: 'text', text: 'reading' }], tool_calls: [{ name: 'view', args: {}, id: 'call-1' }] });
    const second = new AIMessage({ content: [thinking('second')], tool_calls: [{ name: 'view', args: {}, id: 'call-2' }] });
    const model = auditChatModel(new Recording({ responses: ['x'] }), hookOf([], { trace }));
    await model.invoke([new HumanMessage('q'), first, new ToolMessage({ content: 'r', tool_call_id: 'call-1' }), second, new ToolMessage({ content: 'r', tool_call_id: 'call-2' })]);
    const sent = (seen[0] ?? []).filter((message) => message.type === 'ai');
    expect(JSON.stringify(sent[0]?.content)).not.toContain('thinking');
    expect(sent[1]?.content).toEqual([thinking('second')]);
    expect(first.content).toHaveLength(2);
    expect(traced[0]).not.toContain('sig-first');
    expect(traced[0]).toContain('sig-second');
  });

  it('are all taken out by withoutThinking, and withoutEarlierThinking leaves every other block and message as it was', () => {
    const thought = new AIMessage({ content: [thinking('x'), { type: 'text', text: 'reading' }], tool_calls: [{ name: 'view', args: {}, id: 'call-1' }] });
    const plain = new AIMessage({ content: 'no blocks' });
    const human = new HumanMessage('q');
    const [first, second, third] = withoutEarlierThinking([thought, plain, human]);
    expect(first?.content).toEqual([{ type: 'text', text: 'reading' }]);
    expect(Reflect.get(first ?? {}, 'tool_calls')).toEqual(thought.tool_calls);
    expect(second).toBe(plain);
    expect(third).toBe(human);
    const last = new AIMessage({ content: [thinking('last')] });
    expect(withoutEarlierThinking([thought, last])[1]).toBe(last);
    expect(withoutThinking([thought, last]).map((message) => JSON.stringify(message.content))).toEqual([JSON.stringify([{ type: 'text', text: 'reading' }]), JSON.stringify([])]);
  });
});
