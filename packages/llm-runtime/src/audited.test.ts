import { createHash } from 'node:crypto';
import { parseAuditEvent, type AuditEvent, type AuditSink } from '@neburyx-kit/contracts';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { AuditUnavailableError, createAuditedModelCall, type AuditedCallContext, type AuditedModelOptions, type CallRecorderOptions } from './audited.ts';
import { promptRecordOf, type ModelAnswer, type ModelRequest, type TextModel, type TokenUsage } from './text-model.ts';
import { createFixtureModel, replyKey, type FixtureReply } from './testing/index.ts';

const SIGNAL = new AbortController().signal;
const CONFIGURED_MODEL = 'configured-model';
const CONTEXT: AuditedCallContext = { actorId: 'actor-1', traceId: 'tr-1', action: 'test.call' };
const REQUEST: ModelRequest = { promptId: 'test.prompt', version: 4, instructions: 'INSTRUCTIONS-MARKER Answer the question.', values: 'QUESTION-MARKER who is here?' };
const MARKERS = ['INSTRUCTIONS-MARKER', 'QUESTION-MARKER', 'ANSWER-MARKER', 'RECEIVED-MARKER'];
const sha256Of = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const FIXED_INSTANT = '2026-01-02T03:04:05Z';

interface Recorded {
  readonly event: AuditEvent;
  readonly signal: AbortSignal;
}

function recordingSink(failure?: Error): { readonly sink: AuditSink; readonly events: AuditEvent[]; readonly seen: Recorded[] } {
  const events: AuditEvent[] = [];
  const seen: Recorded[] = [];
  return {
    events,
    seen,
    sink: { record: (event, signal) => (failure === undefined ? (events.push(event), seen.push({ event, signal }), Promise.resolve()) : Promise.reject(failure)) },
  };
}

function rig(
  reply: FixtureReply | ((request: ModelRequest) => FixtureReply) = { kind: 'ok', text: 'ANSWER-MARKER a plan', usage: { state: 'known', inputTokens: 12, outputTokens: 34 } },
  options: { failure?: Error; model?: TextModel; modelRef?: string } = {},
) {
  const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: reply } });
  const recorded = recordingSink(options.failure);
  let counter = 0;
  const audited = createAuditedModelCall({
    model: options.model ?? fixture,
    modelRef: options.modelRef ?? CONFIGURED_MODEL,
    sink: recorded.sink,
    now: () => FIXED_INSTANT,
    newEventId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
  });
  return { audited, fixture, ...recorded };
}

const modelCall = (event: AuditEvent | undefined) => (event?.detail.kind === 'model-call' ? event.detail.record : undefined);

describe('a prompt id the audit cannot hold', () => {
  it.each([
    ['an id with a space', { ...REQUEST, promptId: 'a prompt' }],
    ['an empty id', { ...REQUEST, promptId: '' }],
    ['an id that is too long', { ...REQUEST, promptId: 'p'.repeat(201) }],
    ['a version that is not a whole number', { ...REQUEST, version: 1.5 }],
    ['a negative version', { ...REQUEST, version: -1 }],
  ])('is refused before anything is sent: %s', async (_name, request) => {
    const { audited, fixture, events } = rig();
    await expect(audited.call(request, CONTEXT, SIGNAL)).rejects.toBeInstanceOf(RangeError);
    expect(fixture.calls).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe('an answered model call', () => {
  it('returns the answer unchanged and passes the request and the signal to the model', async () => {
    const seen: { request?: ModelRequest; signal?: AbortSignal } = {};
    const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: { kind: 'ok', text: 'a plan' } } });
    const model: TextModel = { complete: (request, signal) => ((seen.request = request), (seen.signal = signal), fixture.complete(request, signal)) };
    const { audited } = rig(undefined, { model });
    expect(await audited.call(REQUEST, CONTEXT, SIGNAL)).toMatchObject({ status: 'ok', text: 'a plan' });
    expect(seen).toEqual({ request: REQUEST, signal: SIGNAL });
  });

  it('records one success event that the contract accepts, with the action, the model, the prompt and the counts', async () => {
    const { audited, events } = rig();
    await audited.call(REQUEST, CONTEXT, SIGNAL);
    expect(events).toHaveLength(1);
    expect(parseAuditEvent(events[0]).ok).toBe(true);
    expect(events[0]).toEqual({
      eventId: '00000000-0000-4000-8000-000000000001',
      at: FIXED_INSTANT,
      action: 'test.call',
      actorId: 'actor-1',
      traceId: 'tr-1',
      result: 'success',
      detail: { kind: 'model-call', record: { outcome: 'ok', model: 'fixture-model', prompt: promptRecordOf(REQUEST), usage: { state: 'known', inputTokens: 12, outputTokens: 34 } } },
    });
  });

  it('takes the action from the context of each call and gives each event its own ID and the injected instant', async () => {
    const { audited, events } = rig();
    await audited.call(REQUEST, { ...CONTEXT, action: 'ai.first' }, SIGNAL);
    await audited.call(REQUEST, { ...CONTEXT, action: 'ai.second' }, SIGNAL);
    expect(events.map((event) => event.action)).toEqual(['ai.first', 'ai.second']);
    expect(new Set(events.map((event) => event.eventId)).size).toBe(2);
    expect(events.map((event) => event.at)).toEqual([FIXED_INSTANT, FIXED_INSTANT]);
  });

  it('records the model the answer names when another model than the configured one answered', async () => {
    const { audited, events } = rig({ kind: 'ok', text: 'a plan', model: 'fallback-model' });
    await audited.call(REQUEST, CONTEXT, SIGNAL);
    expect(modelCall(events[0])).toMatchObject({ model: 'fallback-model' });
  });

  it('records the hash of the fixed instructions only, never the hash of the values', async () => {
    const { audited, events } = rig({ kind: 'ok', text: 'a plan' });
    await audited.call(REQUEST, CONTEXT, SIGNAL);
    await audited.call({ ...REQUEST, values: 'another question entirely' }, CONTEXT, SIGNAL);
    await audited.call({ ...REQUEST, instructions: 'Other instructions.' }, CONTEXT, SIGNAL);
    const hashes = events.map((event) => modelCall(event)?.prompt.sha256);
    expect(hashes[0]).toBe(sha256Of(REQUEST.instructions ?? ''));
    expect(hashes[1]).toBe(hashes[0]);
    expect(hashes[2]).toBe(sha256Of('Other instructions.'));
    expect(JSON.stringify(events)).not.toContain(sha256Of(REQUEST.values));
  });

  it('holds no prompt text, question or reply in the event and writes nothing to the process output', async () => {
    const { audited, events } = rig();
    const written: string[] = [];
    const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => (written.push(String(chunk)), true));
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => (written.push(String(chunk)), true));
    try {
      await audited.call(REQUEST, CONTEXT, SIGNAL);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
    expect(written).toEqual([]);
    for (const marker of MARKERS) expect(JSON.stringify(events)).not.toContain(marker);
  });

  it('calls onProviderAnswer with the answer after the event is stored, and never puts it in an event', async () => {
    const order: string[] = [];
    const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: { kind: 'ok', text: 'ANSWER-MARKER' } } });
    const sink: AuditSink = { record: () => (order.push('event'), Promise.resolve()) };
    const audited = createAuditedModelCall({ model: fixture, modelRef: CONFIGURED_MODEL, sink, now: () => FIXED_INSTANT, newEventId: () => '00000000-0000-4000-8000-000000000001' });
    await audited.call(REQUEST, { ...CONTEXT, onProviderAnswer: (answer) => order.push(`answer ${answer.status}`) }, SIGNAL);
    expect(order).toEqual(['event', 'answer ok']);
  });

  it('exposes modelRef and asProvider, and writes one event for each call of the provider it returns', async () => {
    const { audited, events } = rig({ kind: 'ok', text: 'a plan' });
    expect(audited.modelRef).toBe(CONFIGURED_MODEL);
    const provider = audited.asProvider(CONTEXT);
    await provider.complete(REQUEST, SIGNAL);
    await provider.complete(REQUEST, SIGNAL);
    expect(events).toHaveLength(2);
  });
});

describe('an event that cannot be built', () => {
  it('refuses an answer whose prompt record differs from the one sent: a prompt-mismatch event, no answer and the audit error', async () => {
    const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: { kind: 'ok', text: 'a plan' } } });
    const model: TextModel = { complete: async (request, signal) => ({ ...(await fixture.complete(request, signal)), prompt: { ...promptRecordOf(request), sha256: 'c'.repeat(64) } }) };
    const { audited, events } = rig(undefined, { model });
    const outcome = await audited.call(REQUEST, CONTEXT, SIGNAL).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(AuditUnavailableError);
    expect(outcome).toMatchObject({ code: 'AUDIT_UNAVAILABLE' });
    expect(events).toHaveLength(1);
    expect(parseAuditEvent(events[0]).ok).toBe(true);
    expect(modelCall(events[0])).toMatchObject({ outcome: 'failed', failure: 'prompt-mismatch', model: CONFIGURED_MODEL, usage: { state: 'unknown' } });
  });

  it.each([['a space', 'a model name'], ['201 characters', 'm'.repeat(201)]])('rejects with the audit error, and no text, when the answering model name has %s', async (_name, model) => {
    const { audited, events } = rig({ kind: 'ok', text: 'ANSWER-MARKER', model });
    const outcome = await audited.call(REQUEST, CONTEXT, SIGNAL).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(AuditUnavailableError);
    expect(events).toEqual([]);
  });

  it.each([['a space', 'a model name'], ['201 characters', 'm'.repeat(201)]])('rejects with the audit error, and no answer, when the configured model of a refusal has %s', async (_name, modelRef) => {
    const { audited, events } = rig({ kind: 'refused' }, { modelRef });
    const outcome = await audited.call(REQUEST, CONTEXT, SIGNAL).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(AuditUnavailableError);
    expect(events).toEqual([]);
  });
});

describe('a refused, failed or thrown call', () => {
  it('returns a refusal unchanged and records a refused event under the configured model with the answer counts', async () => {
    const { audited, events } = rig({ kind: 'refused', usage: { state: 'known', inputTokens: 5, outputTokens: 0 } });
    expect((await audited.call(REQUEST, CONTEXT, SIGNAL)).status).toBe('refused');
    expect(events).toHaveLength(1);
    expect(events[0]?.result).toBe('refused');
    expect(modelCall(events[0])).toMatchObject({ outcome: 'refused', model: CONFIGURED_MODEL, usage: { state: 'known', inputTokens: 5, outputTokens: 0 } });
  });

  it.each(['timeout', 'unreachable', 'rejected', 'rate-limited', 'provider-error', 'bad-reply', 'truncated'] as const)('returns the failure %s unchanged and records it with unknown usage', async (code) => {
    const { audited, events } = rig({ kind: 'failed', code });
    expect(await audited.call(REQUEST, CONTEXT, SIGNAL)).toMatchObject({ status: 'failed', code });
    expect(events[0]?.result).toBe('failed');
    expect(modelCall(events[0])).toMatchObject({ outcome: 'failed', failure: code, model: CONFIGURED_MODEL, usage: { state: 'unknown' } });
  });

  it('records the usage of a failure when the answer carries it', async () => {
    const { audited, events } = rig({ kind: 'failed', code: 'truncated', usage: { state: 'known', inputTokens: 12, outputTokens: 256 } });
    await audited.call(REQUEST, CONTEXT, SIGNAL);
    expect(modelCall(events[0])).toMatchObject({ usage: { state: 'known', inputTokens: 12, outputTokens: 256 } });
  });

  it('keeps a received text out of the event of a refused or a failed answer', async () => {
    for (const kind of ['refused', 'failed'] as const) {
      const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: kind === 'refused' ? { kind } : { kind, code: 'bad-reply' } } });
      const model: TextModel = { complete: async (request, signal) => ({ ...(await fixture.complete(request, signal)), received: 'RECEIVED-MARKER' }) as ModelAnswer };
      const { audited, events } = rig(undefined, { model });
      const answer = await audited.call(REQUEST, CONTEXT, SIGNAL);
      expect(answer).toMatchObject({ received: 'RECEIVED-MARKER' });
      expect(JSON.stringify(events)).not.toContain('RECEIVED-MARKER');
    }
  });

  it('records a failed event with the failure provider-error and rethrows the original error when the model throws', async () => {
    const boom = new Error('the model broke: ANSWER-MARKER');
    const { audited, events } = rig(undefined, { model: { complete: () => Promise.reject(boom) } });
    await expect(audited.call(REQUEST, CONTEXT, SIGNAL)).rejects.toBe(boom);
    expect(events).toHaveLength(1);
    expect(modelCall(events[0])).toMatchObject({ outcome: 'failed', failure: 'provider-error', usage: { state: 'unknown' } });
    expect(JSON.stringify(events)).not.toContain('ANSWER-MARKER');
  });

  it('records a cancelled event, whose result is failed, when the signal was aborted, and still records it', async () => {
    const controller = new AbortController();
    const { audited, seen } = rig(undefined, { model: { complete: () => (controller.abort(), Promise.reject(new Error('aborted'))) } });
    await expect(audited.call(REQUEST, CONTEXT, controller.signal)).rejects.toThrow('aborted');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.event.result).toBe('failed');
    expect(modelCall(seen[0]?.event)).toMatchObject({ outcome: 'cancelled' });
    expect(seen[0]?.signal.aborted).toBe(false);
  });
});

describe('the counts of the usage', () => {
  it.each<[string, TokenUsage]>([
    ['unknown usage', { state: 'unknown' }],
    ['a decimal count', { state: 'known', inputTokens: 1.5, outputTokens: 2.5 }],
    ['a negative count', { state: 'known', inputTokens: -1, outputTokens: -2 }],
    ['counts that are not numbers', { state: 'known', inputTokens: Number.NaN, outputTokens: Number.POSITIVE_INFINITY }],
    ['one count that is not a whole non-negative number', { state: 'known', inputTokens: 3, outputTokens: 1.5 }],
  ])('are recorded as unknown for %s, never as a number, and the answer is returned', async (_name, usage) => {
    const { audited, events } = rig({ kind: 'ok', text: 'a plan', usage });
    expect((await audited.call(REQUEST, CONTEXT, SIGNAL)).status).toBe('ok');
    expect(parseAuditEvent(events[0]).ok).toBe(true);
    expect(modelCall(events[0])?.usage).toEqual({ state: 'unknown' });
  });

  it('record a cache count that is not a whole non-negative number as absent and keep the other counts', async () => {
    const { audited, events } = rig({ kind: 'ok', text: 't', usage: { state: 'known', inputTokens: 12, outputTokens: 5, cacheReadTokens: -1, cacheWriteTokens: 40 } });
    await audited.call(REQUEST, CONTEXT, SIGNAL);
    expect(modelCall(events[0])?.usage).toEqual({ state: 'known', inputTokens: 12, outputTokens: 5, cacheWriteTokens: 40 });
  });

  it.each(['ok', 'refused', 'failed'] as const)('record the cache counts of a %s answer next to the other counts', async (kind) => {
    const usage: TokenUsage = { state: 'known', inputTokens: 12, outputTokens: 5, cacheReadTokens: 300, cacheWriteTokens: 40 };
    const reply: FixtureReply = kind === 'ok' ? { kind, text: 'a plan', usage } : kind === 'refused' ? { kind, usage } : { kind, code: 'truncated', usage };
    const { audited, events } = rig(reply);
    await audited.call(REQUEST, CONTEXT, SIGNAL);
    expect(modelCall(events[0])?.usage).toEqual(usage);
  });

  it('leave a count the answer did not state out of the event, and keep a stated zero', async () => {
    const eventFor = async (usage: TokenUsage): Promise<AuditEvent | undefined> => {
      const { audited, events } = rig({ kind: 'ok', text: 't', usage });
      await audited.call(REQUEST, CONTEXT, SIGNAL);
      return events[0];
    };
    expect(modelCall(await eventFor({ state: 'known', inputTokens: 1, outputTokens: 2 }))?.usage).toEqual({ state: 'known', inputTokens: 1, outputTokens: 2 });
    expect(modelCall(await eventFor({ state: 'known', inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }))?.usage).toEqual({ state: 'known', inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });
});

describe('a call whose audit cannot be written', () => {
  const SINK_FAILURE = new Error('the sink broke: SINK-TEXT-MARKER');
  const ids = { eventId: '00000000-0000-4000-8000-000000000001' };

  it.each<[string, FixtureReply, string]>([
    ['an answer', { kind: 'ok', text: 'ANSWER-MARKER a plan', usage: { state: 'known', inputTokens: 12, outputTokens: 34 } }, 'known'],
    ['a refusal', { kind: 'refused' }, 'unknown'],
    ['a failure', { kind: 'failed', code: 'timeout' }, 'unknown'],
  ])('rejects with the audit error for %s, with the sink rejection as the cause and no answer', async (_name, reply, usageState) => {
    const { audited } = rig(reply, { failure: SINK_FAILURE });
    const outcome = await audited.call(REQUEST, CONTEXT, SIGNAL).then(
      (answer) => answer,
      (error: unknown) => error,
    );
    expect(outcome).toBeInstanceOf(AuditUnavailableError);
    expect(outcome).toMatchObject({ code: 'AUDIT_UNAVAILABLE', ...ids, usage: { state: usageState }, cause: SINK_FAILURE });
  });

  it('rejects the same way through asProvider', async () => {
    const { audited } = rig(undefined, { failure: SINK_FAILURE });
    await expect(audited.asProvider(CONTEXT).complete(REQUEST, SIGNAL)).rejects.toBeInstanceOf(AuditUnavailableError);
  });

  it('holds the usage the event holds and no text, in its fields, its message and its serialised forms', async () => {
    const { audited } = rig(undefined, { failure: SINK_FAILURE });
    const error = await audited.call(REQUEST, CONTEXT, SIGNAL).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AuditUnavailableError);
    if (!(error instanceof AuditUnavailableError)) return;
    expect(Object.keys(error).sort()).toEqual(['code', 'eventId', 'usage']);
    expect(error.usage).toEqual({ state: 'known', inputTokens: 12, outputTokens: 34 });
    const text = [JSON.stringify(error), String(error), error.message, JSON.stringify(Object.entries(error))].join(' ');
    for (const marker of [...MARKERS, 'SINK-TEXT-MARKER']) expect(text).not.toContain(marker);
  });

  it('rejects with the error the model threw as the cause when the failed event cannot be written either', async () => {
    const boom = new Error('broke');
    const { audited } = rig(undefined, { failure: SINK_FAILURE, model: { complete: () => Promise.reject(boom) } });
    await expect(audited.call(REQUEST, CONTEXT, SIGNAL)).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE', cause: boom, usage: { state: 'unknown' } });
  });

  it('rejects with the error of a cancelled call as the cause when the cancelled event cannot be written either', async () => {
    const controller = new AbortController();
    const aborted = new Error('aborted');
    const { audited } = rig(undefined, { failure: SINK_FAILURE, model: { complete: () => (controller.abort(), Promise.reject(aborted)) } });
    await expect(audited.call(REQUEST, CONTEXT, controller.signal)).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE', cause: aborted });
  });

  it('rejects when the sink throws before it returns a promise', async () => {
    const sink: AuditSink = { record: () => { throw SINK_FAILURE; } };
    const audited = createAuditedModelCall({ model: createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: { kind: 'ok', text: 'a plan' } } }), modelRef: CONFIGURED_MODEL, sink, now: () => FIXED_INSTANT, newEventId: () => ids.eventId });
    await expect(audited.call(REQUEST, CONTEXT, SIGNAL)).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE', cause: SINK_FAILURE });
  });

  it('never calls onProviderAnswer when the sink rejects, for any answer status', async () => {
    for (const reply of [{ kind: 'ok', text: 'ANSWER-MARKER' }, { kind: 'refused' }, { kind: 'failed', code: 'timeout' }] as const) {
      const given: ModelAnswer[] = [];
      const { audited } = rig(reply, { failure: SINK_FAILURE });
      await expect(audited.call(REQUEST, { ...CONTEXT, onProviderAnswer: (answer) => given.push(answer) }, SIGNAL)).rejects.toBeInstanceOf(AuditUnavailableError);
      expect(given).toEqual([]);
    }
  });

  it('never calls onProviderAnswer for an answer whose prompt differs from the one sent, whichever way the sink settles', async () => {
    const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: { kind: 'ok', text: 'ANSWER-MARKER' } } });
    const model: TextModel = { complete: async (request, signal) => ({ ...(await fixture.complete(request, signal)), prompt: { ...promptRecordOf(request), sha256: 'c'.repeat(64) } }) };
    for (const failure of [undefined, SINK_FAILURE]) {
      const given: ModelAnswer[] = [];
      const { audited } = rig(undefined, { model, ...(failure === undefined ? {} : { failure }) });
      await expect(audited.call(REQUEST, { ...CONTEXT, onProviderAnswer: (answer) => given.push(answer) }, SIGNAL)).rejects.toBeInstanceOf(AuditUnavailableError);
      expect(given).toEqual([]);
    }
  });

  it('does not return an answer, or call onProviderAnswer, before a sink that has not settled does', async () => {
    const fixture = createFixtureModel({ replies: { [replyKey(REQUEST.promptId, REQUEST.version)]: { kind: 'ok', text: 'ANSWER-MARKER' } } });
    let release: (() => void) | undefined;
    const sink: AuditSink = { record: () => new Promise<void>((resolve) => (release = resolve)) };
    const audited = createAuditedModelCall({ model: fixture, modelRef: CONFIGURED_MODEL, sink, now: () => FIXED_INSTANT, newEventId: () => '00000000-0000-4000-8000-000000000001' });
    const given: ModelAnswer[] = [];
    let answered = false;
    const pending = audited.call(REQUEST, { ...CONTEXT, onProviderAnswer: (answer) => given.push(answer) }, SIGNAL).then((answer) => ((answered = true), answer));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
    expect(given).toEqual([]);
    release?.();
    expect(await pending).toMatchObject({ status: 'ok' });
    expect(given).toHaveLength(1);
  });

  it('rejects the same way whatever the environment holds', async () => {
    for (const name of ['AUDIT_FAIL_OPEN', 'LLM_AUDIT_OPTIONAL', 'AUDIT_OPTIONAL']) vi.stubEnv(name, 'true');
    try {
      const { audited } = rig(undefined, { failure: SINK_FAILURE });
      await expect(audited.call(REQUEST, CONTEXT, SIGNAL)).rejects.toBeInstanceOf(AuditUnavailableError);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('offers no option that keeps an answer after a rejected write or turns the refusal off', () => {
    expectTypeOf<keyof CallRecorderOptions>().toEqualTypeOf<'sink' | 'now' | 'newEventId'>();
    expectTypeOf<keyof AuditedModelOptions>().toEqualTypeOf<'sink' | 'now' | 'newEventId' | 'model' | 'modelRef'>();
    expectTypeOf<keyof AuditedCallContext>().toEqualTypeOf<'action' | 'actorId' | 'traceId' | 'sink' | 'onProviderAnswer'>();
  });
});

describe('a sink given for one call', () => {
  it('receives the events of that call and the default sink does not', async () => {
    const { audited, events } = rig();
    const own = recordingSink();
    await audited.call(REQUEST, { ...CONTEXT, sink: own.sink }, SIGNAL);
    expect(own.events).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it('lets a host adapter rebuild its own event from the neutral event and the scope of the call', async () => {
    const { audited } = rig({ kind: 'failed', code: 'timeout', usage: { state: 'known', inputTokens: 3, outputTokens: 0 } });
    const scope = { actorRole: 'reviewer', investigationId: 'inv-1', sourceId: 'src-1', runId: 'run-1', patternCatalog: { count: 2, sha256: 'b'.repeat(64) } };
    const stored: Record<string, unknown>[] = [];
    const adapter: AuditSink = {
      record: (event) => {
        const record = event.detail.kind === 'model-call' ? event.detail.record : undefined;
        stored.push({ ...scope, action: event.action, result: event.result, outcome: record?.outcome, modelRef: record?.model });
        return Promise.resolve();
      },
    };
    await audited.call(REQUEST, { ...CONTEXT, sink: adapter }, SIGNAL);
    expect(stored).toEqual([{ ...scope, action: 'test.call', result: 'failed', outcome: 'failed', modelRef: CONFIGURED_MODEL }]);
  });
});
