import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { INVALID_SPAN_CONTEXT, trace } from '@opentelemetry/api';
import type { AuditEvent } from '@neburyx-kit/contracts';
import { createCallRecorder, type AuditedModelHook } from '@neburyx-kit/llm-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAnthropicChatModel, createOpenAiCompatibleChatModel } from './chat-model.ts';
import { ProviderSettingError } from './errors.ts';
import { completion, json, message, startLocalStub, type LocalStub } from './testing/index.ts';

const KEY = ['generated', 'credential', '4711'].join('-');
let stub: LocalStub;
let elsewhere: LocalStub;
beforeAll(async () => {
  stub = await startLocalStub();
  elsewhere = await startLocalStub();
});
afterAll(async () => {
  await stub.close();
  await elsewhere.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const server of [stub, elsewhere]) {
    server.bodies.length = 0;
    server.headers.length = 0;
    server.urls.length = 0;
  }
});

const hookOf = (events: AuditEvent[]): AuditedModelHook => {
  let counter = 0;
  return {
    recorder: createCallRecorder({
      sink: { record: (event) => (events.push(event), Promise.resolve()) },
      now: () => '2026-01-02T03:04:05Z',
      newEventId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
    }),
    context: () => ({ action: 'sample.agent', actorId: 'actor-1', traceId: 'tr-1' }),
    promptId: 'sample.agent',
    promptVersion: 1,
    modelRef: 'model-a',
  };
};

const anthropicOptions = (cacheEnabled: boolean, events: AuditEvent[] = [], baseUrl: string = stub.baseUrl) => ({
  model: 'model-a',
  baseUrl,
  credential: () => KEY,
  limits: { timeoutMs: 5_000, maxTokens: 321, effort: 'low' as const },
  cache: { enabled: cacheEnabled, ttl: '1h' as const },
  hook: hookOf(events),
});
const openAiOptions = (events: AuditEvent[] = [], baseUrl: string = stub.baseUrl) => ({ model: 'local-model', baseUrl, limits: { timeoutMs: 5_000, maxTokens: 111 }, hook: hookOf(events) });
const messageWithCache = message({ usage: { input_tokens: 30, output_tokens: 4, cache_read_input_tokens: 20, cache_creation_input_tokens: 5 } });
const body = (index: number): Record<string, unknown> => JSON.parse(stub.bodies[index] ?? '{}') as Record<string, unknown>;
const messages = [new SystemMessage('rules'), new HumanMessage('q')];

describe('the Anthropic chat model', () => {
  it('sends the model, the output limit, the effort, the credential and breakpoints with the configured lifetime, and none with caching off, and records the call once with its counts', async () => {
    const events: AuditEvent[] = [];
    stub.reply = json(200, messageWithCache);
    const on = await createAnthropicChatModel(anthropicOptions(true, events));
    await on?.invoke(messages);
    const off = await createAnthropicChatModel(anthropicOptions(false, events));
    await off?.invoke(messages);
    expect(body(0)).toMatchObject({ model: 'model-a', max_tokens: 321, output_config: { effort: 'low' } });
    expect(JSON.stringify(body(0))).toContain('"ttl":"1h"');
    expect(JSON.stringify(body(1))).not.toContain('cache_control');
    expect(JSON.stringify(stub.headers[0])).toContain(KEY);
    expect(events).toHaveLength(2);
    expect(events[0]?.detail).toMatchObject({ kind: 'model-call', record: { usage: { state: 'known', inputTokens: 30, outputTokens: 4, cacheReadTokens: 20, cacheWriteTokens: 5 } } });
  });

  it.each([
    ['absent', () => undefined],
    ['blank', () => ' '],
    ['a function that throws', () => { throw new Error('PRIVATE-PATH'); }],
  ])('is unavailable when the credential is %s, and never names it', async (_name, credential) => {
    expect(await createAnthropicChatModel({ ...anthropicOptions(false), credential })).toBeUndefined();
  });

  it('reads the credential once, when it is built', async () => {
    let reads = 0;
    stub.reply = json(200, message());
    const model = await createAnthropicChatModel({ ...anthropicOptions(false), credential: () => (reads++, KEY) });
    await model?.invoke(messages);
    await model?.invoke(messages);
    expect(reads).toBe(1);
  });

  it('makes no retry: a service that answers 529 is called exactly once and the call is recorded as failed with provider-error', async () => {
    const events: AuditEvent[] = [];
    stub.reply = json(529, { type: 'error', error: { type: 'overloaded_error', message: 'busy' } });
    const model = await createAnthropicChatModel(anthropicOptions(false, events));
    await expect(model?.invoke([new HumanMessage('q')])).rejects.toMatchObject({ code: 'provider-error' });
    expect(stub.bodies).toHaveLength(1);
    expect(events.map((event) => event.result)).toEqual(['failed']);
    expect(events[0]?.detail).toMatchObject({ record: { failure: 'provider-error' } });
  });
});

describe('the OpenAI-compatible chat model', () => {
  it('sends to the host URL with the model and the output limit, no cache marker, a placeholder bearer value, and records one event', async () => {
    const events: AuditEvent[] = [];
    stub.reply = json(200, completion({ usage: { prompt_tokens: 9, completion_tokens: 2, total_tokens: 11 } }));
    const model = await createOpenAiCompatibleChatModel(openAiOptions(events));
    await model?.invoke(messages);
    expect(stub.urls[0]).toBe('/v1/chat/completions');
    expect(body(0)).toMatchObject({ model: 'local-model' });
    expect(JSON.stringify(body(0))).toContain('111');
    expect(JSON.stringify(body(0))).not.toContain('cache_control');
    expect(stub.headers[0]?.['authorization']).toBe('Bearer a-local-server-needs-no-key');
    expect(events).toHaveLength(1);
  });

  it('sends the host credential as the bearer value when one is given, and is unavailable when it cannot be used', async () => {
    stub.reply = json(200, completion());
    const model = await createOpenAiCompatibleChatModel({ ...openAiOptions(), credential: () => KEY });
    await model?.invoke(messages);
    expect(stub.headers[0]?.['authorization']).toBe(`Bearer ${KEY}`);
    expect(await createOpenAiCompatibleChatModel({ ...openAiOptions(), credential: () => undefined })).toBeUndefined();
  });
});

describe('the destination of both chat models', () => {
  it.each(['/llm', '/llm/', '/a/b'])('sends under the path prefix %s of the base URL, with no double slash', async (prefix) => {
    const path = prefix.replace(/\/+$/u, '');
    stub.reply = json(200, message());
    await (await createAnthropicChatModel(anthropicOptions(false, [], `${stub.baseUrl}${prefix}`)))?.invoke(messages);
    stub.reply = json(200, completion());
    await (await createOpenAiCompatibleChatModel(openAiOptions([], `${stub.baseUrl}${prefix}`)))?.invoke(messages);
    expect(stub.urls.map((url) => url.split('?')[0])).toEqual([`${path}/v1/messages`, `${path}/v1/chat/completions`]);
  });

  it.each(['https://user:secret@service.test', '::garbage::value', 'https://service.test/gateway/secret-path?secret=1', 'https://service.test?secret=1', 'https://service.test/#secret'])('refuses the URL %s when either model is built, naming the setting and never the value', async (baseUrl) => {
    for (const build of [() => createAnthropicChatModel(anthropicOptions(false, [], baseUrl)), () => createOpenAiCompatibleChatModel(openAiOptions([], baseUrl))]) {
      const failure = await build().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(ProviderSettingError);
      expect((failure as Error).message).not.toContain('secret');
      expect((failure as Error).message).not.toContain(baseUrl);
    }
  });

  it('follows no redirect: the invoked model fails as unreachable and the other server receives nothing', async () => {
    for (const build of [() => createAnthropicChatModel(anthropicOptions(false)), () => createOpenAiCompatibleChatModel(openAiOptions())]) {
      stub.reply = (response) => {
        response.writeHead(307, { location: `${elsewhere.baseUrl}/v1/messages` });
        response.end();
      };
      const model = await build();
      await expect(model?.invoke([new HumanMessage('q')])).rejects.toMatchObject({ code: 'unreachable' });
    }
    expect(elsewhere.bodies).toHaveLength(0);
  });

  it('hands the host the error code redirect-refused for a refused redirect, and no target', async () => {
    for (const build of [(hook: AuditedModelHook) => createAnthropicChatModel({ ...anthropicOptions(false), hook }), (hook: AuditedModelHook) => createOpenAiCompatibleChatModel({ ...openAiOptions(), hook })]) {
      stub.reply = (response) => {
        response.writeHead(307, { location: `${elsewhere.baseUrl}/v1/messages?secret=REDIRECT-QUERY` });
        response.end();
      };
      const reported: unknown[] = [];
      const model = await build({ ...hookOf([]), onFailure: (failure) => reported.push(failure) });
      await model?.invoke([new HumanMessage('q')]).catch(() => undefined);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({ errorCode: 'redirect-refused' });
      expect(JSON.stringify(reported)).not.toMatch(/REDIRECT-QUERY|127\.0\.0\.1/);
    }
  });

  it('sends only to the host URL with the SDK settings for another destination, a credential and an organization in the environment', async () => {
    for (const [name, value] of [['ANTHROPIC_API_KEY', 'ambient-key'], ['ANTHROPIC_AUTH_TOKEN', 'ambient-token'], ['ANTHROPIC_BASE_URL', elsewhere.baseUrl], ['ANTHROPIC_API_URL', elsewhere.baseUrl], ['OPENAI_API_KEY', 'ambient-key'], ['OPENAI_BASE_URL', elsewhere.baseUrl], ['OPENAI_ORG_ID', 'ambient-org'], ['OPENAI_PROJECT_ID', 'ambient-project']] as const) vi.stubEnv(name, value);
    stub.reply = json(200, message());
    await (await createAnthropicChatModel(anthropicOptions(false)))?.invoke(messages);
    stub.reply = json(200, completion());
    await (await createOpenAiCompatibleChatModel(openAiOptions()))?.invoke(messages);
    expect(stub.bodies).toHaveLength(2);
    expect(elsewhere.bodies).toHaveLength(0);
    expect(JSON.stringify(stub.headers)).not.toMatch(/ambient/);
  });
});

describe('logs and traces', () => {
  it('writes no debug log and makes no trace span, though the SDKs are told to (their environment variables)', async () => {
    const written = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    vi.stubEnv('ANTHROPIC_LOG', 'debug');
    vi.stubEnv('OPENAI_LOG', 'debug');
    vi.stubEnv('ANTHROPIC_OPEN_TELEMETRY_TRACES_CONTENT_MODE', 'content');
    let spans = 0;
    const span = trace.wrapSpanContext(INVALID_SPAN_CONTEXT);
    const tracer = {
      startSpan: () => (spans++, span),
      startActiveSpan: (...args: unknown[]) => {
        spans++;
        return (args[args.length - 1] as (given: typeof span) => unknown)(span);
      },
    };
    trace.setGlobalTracerProvider({ getTracer: () => tracer as never });
    try {
      stub.reply = json(200, message());
      await (await createAnthropicChatModel(anthropicOptions(false)))?.invoke([new HumanMessage('SENTINEL-QUESTION')]);
      stub.reply = json(200, completion());
      await (await createOpenAiCompatibleChatModel(openAiOptions()))?.invoke([new HumanMessage('SENTINEL-QUESTION')]);
      expect(written.flatMap((spy) => spy.mock.calls)).toEqual([]);
      expect(spans).toBe(0);
    } finally {
      trace.disable();
    }
  });
});
