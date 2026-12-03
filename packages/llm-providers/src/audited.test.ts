import { createHash } from 'node:crypto';
import type { AuditEvent, AuditSink } from '@neburyx-kit/contracts';
import { createAuditedModelCall, type AuditedCallContext, type ModelRequest, type TextModel } from '@neburyx-kit/llm-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAnthropicModel } from './anthropic.ts';
import { createLocalModel } from './local.ts';
import { completion, json, message, startLocalStub, type LocalStub, type StubReply } from './testing/index.ts';

const KEY = ['generated', 'credential', '4711'].join('-');
const CONTEXT: AuditedCallContext = { actorId: 'actor-1', traceId: 'tr-1', action: 'sample.call' };
const REQUEST: ModelRequest = { promptId: 'sample.prompt', version: 3, instructions: 'INSTRUCTIONS-MARKER Summarise the view.', values: 'VIEW-MARKER a view' };
const sha256Of = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const SIGNAL = (): AbortSignal => new AbortController().signal;

let stub: LocalStub;
beforeAll(async () => {
  stub = await startLocalStub();
});
afterAll(() => stub.close());

const adapters: readonly (readonly [string, () => TextModel, (kind: 'ok' | 'refused' | 'other-model') => StubReply, (text: string) => string])[] = [
  [
    'Anthropic',
    () => createAnthropicModel({ model: 'model-a', baseUrl: stub.baseUrl, credential: () => KEY, limits: { timeoutMs: 400, maxRetries: 0, maxTokens: 512, effort: 'low' }, cache: { enabled: true, ttl: '5m' } }),
    (kind) => (kind === 'ok' ? json(200, message()) : kind === 'refused' ? json(200, message({ stop_reason: 'refusal', content: [] })) : json(200, message({ model: 'model-b' }))),
    (body) => (JSON.parse(body) as { system?: { text: string }[] }).system?.[0]?.text ?? '',
  ],
  [
    'local-server',
    () => createLocalModel({ baseUrl: stub.baseUrl, model: 'local-model', limits: { timeoutMs: 400, maxTokens: 512 } }),
    (kind) => (kind === 'ok' ? json(200, completion()) : kind === 'refused' ? json(200, completion({}, { refusal: 'no', content: '' })) : json(200, completion({ model: 'model-b' }))),
    (body) => (JSON.parse(body) as { messages: { role: string; content: string }[] }).messages.find((entry) => entry.role === 'system')?.content ?? '',
  ],
];

function recordingSink(): { readonly sink: AuditSink; readonly events: AuditEvent[] } {
  const events: AuditEvent[] = [];
  return { events, sink: { record: (event) => (events.push(event), Promise.resolve()) } };
}

function audited(model: TextModel): { call: ReturnType<typeof createAuditedModelCall>; events: AuditEvent[] } {
  const recorded = recordingSink();
  let counter = 0;
  const call = createAuditedModelCall({ model, modelRef: 'model-a', sink: recorded.sink, now: () => '2026-01-02T03:04:05Z', newEventId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` });
  return { call, events: recorded.events };
}

describe.each(adapters)('the %s adapter behind the audited call', (_name, build, replyFor, instructionsOf) => {
  it('audits the hash of the fixed instructions and no hash of the values, the filled text or the request body, and no text', async () => {
    const { call, events } = audited(build());
    stub.reply = replyFor('ok');
    stub.bodies.length = 0;
    expect((await call.call(REQUEST, CONTEXT, SIGNAL())).status).toBe('ok');
    expect(stub.bodies).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: 'sample.call', detail: { kind: 'model-call', record: { outcome: 'ok', prompt: { id: 'sample.prompt', version: 3, sha256: sha256Of(REQUEST.instructions ?? '') } } } });
    expect(instructionsOf(stub.bodies[0] ?? '')).toBe(REQUEST.instructions);
    const written = JSON.stringify(events);
    for (const hash of [sha256Of(REQUEST.values), sha256Of(`${REQUEST.instructions}\n\n${REQUEST.values}`), sha256Of(stub.bodies[0] ?? '')]) {
      expect(written).not.toContain(hash);
      expect(written).not.toContain(hash.toUpperCase());
    }
    expect(written).not.toMatch(/MARKER|A synthetic answer/);
  });

  it('writes one failed event for a server that never replies and one refused event for a refusal, and the answers carry no text', async () => {
    const { call, events } = audited(build());
    stub.reply = () => undefined;
    const timedOut = await call.call(REQUEST, CONTEXT, SIGNAL());
    expect(timedOut).toMatchObject({ status: 'failed', code: 'timeout' });
    stub.reply = replyFor('refused');
    const refused = await call.call(REQUEST, CONTEXT, SIGNAL());
    expect(refused.status).toBe('refused');
    expect(events.map((event) => (event.detail.kind === 'model-call' ? event.detail.record.outcome : ''))).toEqual(['failed', 'refused']);
    for (const answer of [timedOut, refused]) expect(answer).not.toHaveProperty('text');
  });

  it('records the model the reply names when another model answered', async () => {
    const { call, events } = audited(build());
    stub.reply = replyFor('other-model');
    await call.call(REQUEST, CONTEXT, SIGNAL());
    expect(events[0]?.detail).toMatchObject({ record: { model: 'model-b' } });
  });
});
