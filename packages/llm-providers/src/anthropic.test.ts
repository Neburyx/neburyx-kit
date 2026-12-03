import { INVALID_SPAN_CONTEXT, trace } from '@opentelemetry/api';
import type { ModelAnswer, ModelRequest } from '@neburyx-kit/llm-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAnthropicModel, type AnthropicModelOptions } from './anthropic.ts';
import { ProviderSettingError } from './errors.ts';
import { json, message, startLocalStub, type LocalStub, type StubReply } from './testing/index.ts';

const KEY = ['generated', 'credential', '4711'].join('-');
const REQUEST: ModelRequest = { promptId: 'sample.prompt', version: 1, instructions: 'Summarise the view in two sentences.', values: 'a synthetic view of two shapes' };
const SIGNAL = new AbortController().signal;

let stub: LocalStub;
beforeAll(async () => {
  stub = await startLocalStub();
});
afterAll(() => stub.close());
afterEach(() => {
  stub.bodies.length = 0;
  stub.headers.length = 0;
  stub.urls.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const raw =
  (status: number, text: string): StubReply =>
  (response) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(text);
  };

const options = (extra: Partial<AnthropicModelOptions> = {}): AnthropicModelOptions => ({
  model: 'model-a',
  baseUrl: stub.baseUrl,
  credential: () => KEY,
  limits: { timeoutMs: 2_000, maxRetries: 0, maxTokens: 321, effort: 'high' },
  cache: { enabled: true, ttl: '5m' },
  ...extra,
});

async function answerTo(reply: StubReply, extra: Partial<AnthropicModelOptions> = {}, request: ModelRequest = REQUEST): Promise<ModelAnswer> {
  stub.reply = reply;
  return createAnthropicModel(options(extra)).complete(request, SIGNAL);
}

const sent = (): Record<string, unknown> => JSON.parse(stub.bodies.at(-1) ?? '{}') as Record<string, unknown>;

describe('the request', () => {
  it('is one message to the Messages API at the host URL, with the model, the limit, the effort and the filled prompt, and the credential as the only credential', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'ambient-key');
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'ambient-token');
    vi.stubEnv('ANTHROPIC_PROFILE', 'ambient-profile');
    vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:1');
    const answer = await answerTo(json(200, message()), { cache: { enabled: false, ttl: '5m' } });
    expect(answer.status).toBe('ok');
    expect(stub.bodies).toHaveLength(1);
    expect(stub.urls[0]).toBe('/v1/messages');
    const body = sent();
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config']);
    expect(body).toMatchObject({ model: 'model-a', max_tokens: 321, output_config: { effort: 'high' } });
    expect(body['messages']).toEqual([{ role: 'user', content: `${REQUEST.instructions}\n\n${REQUEST.values}` }]);
    const headers = stub.headers[0] ?? {};
    expect(headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(headers['x-api-key']).toBeUndefined();
    expect(JSON.stringify(headers)).not.toMatch(/ambient/);
  });

  it('never sends sampling parameters, tools, a system prompt (with caching off), thinking or an assistant turn', async () => {
    await answerTo(json(200, message()), { cache: { enabled: false, ttl: '5m' } });
    const text = stub.bodies[0] ?? '';
    for (const name of ['temperature', 'top_p', 'top_k', 'tools', 'tool_choice', 'system', 'thinking', 'stop_sequences']) expect(text).not.toContain(`"${name}"`);
    expect((sent()['messages'] as { role: string }[]).map((entry) => entry.role)).toEqual(['user']);
  });

  it('writes nothing to the process output or error output, and produces no trace span, with the SDK switches for logs and trace content on', async () => {
    const out = vi.spyOn(process.stdout, 'write');
    const err = vi.spyOn(process.stderr, 'write');
    const log = vi.spyOn(console, 'log');
    const debug = vi.spyOn(console, 'debug');
    vi.stubEnv('ANTHROPIC_LOG', 'debug');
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
      await answerTo(json(200, message()));
      await answerTo(json(500, { type: 'error', error: { type: 'api_error', message: 'prompt text and key must not leak' } }));
    } finally {
      trace.disable();
    }
    for (const spy of [out, err, log, debug]) {
      const written = spy.mock.calls.map((call) => String(call[0])).join('');
      expect(written).not.toContain(KEY);
      expect(written).not.toContain('a synthetic view');
    }
    expect(debug).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(spans).toBe(0);
  });

  it('can make the library write one warning for a model name it has retired, with the model name only, never the credential or the prompt', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await answerTo(json(200, message()), { model: 'claude-sonnet-4-5' });
    const written = warn.mock.calls.map((call) => String(call[0])).join('');
    expect(written).toContain("'claude-sonnet-4-5'");
    expect(written).not.toContain(KEY);
    expect(written).not.toContain('a synthetic view');
  });

  it.each(['https://user:secret@service.test', '::garbage::value', 'https://service.test/gateway/secret-path?secret=1', 'https://service.test?secret=1', 'https://service.test/#secret'])('refuses the URL %s when the model is built, naming the setting and never the value', (baseUrl) => {
    let failure: unknown;
    try {
      createAnthropicModel(options({ baseUrl }));
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ProviderSettingError);
    expect((failure as Error).message).toContain('the Anthropic service URL');
    expect((failure as Error).message).not.toContain('secret');
    expect((failure as Error).message).not.toContain(baseUrl);
  });
});

describe('the answers', () => {
  it('is ok with the text, the usage, the model the reply names and the prompt record', async () => {
    const answer = await answerTo(json(200, message({ model: 'model-b' })));
    expect(answer).toMatchObject({ status: 'ok', text: 'A synthetic answer.', usage: { state: 'known', inputTokens: 12, outputTokens: 34 }, model: 'model-b', prompt: { id: 'sample.prompt', version: 1 } });
  });

  it('names the configured model when the reply names none', async () => {
    expect(await answerTo(json(200, message({ model: undefined })))).toMatchObject({ status: 'ok', model: 'model-a' });
  });

  it('joins the text blocks in order and holds no thinking text', async () => {
    const answer = await answerTo(json(200, message({ content: [{ type: 'thinking', thinking: 'secret reasoning', signature: 's' }, { type: 'text', text: 'One. ' }, { type: 'text', text: 'Two.' }] })));
    expect(answer).toMatchObject({ status: 'ok', text: 'One. Two.' });
    expect(JSON.stringify(answer)).not.toContain('secret reasoning');
  });

  it('accepts stop_sequence as an end', async () => {
    expect((await answerTo(json(200, message({ stop_reason: 'stop_sequence' })))).status).toBe('ok');
  });

  it('is refused whatever the content holds, even when it is missing', async () => {
    expect(await answerTo(json(200, message({ stop_reason: 'refusal', content: undefined })))).toMatchObject({ status: 'refused' });
  });

  it('is refused, with usage and no text, when the model refuses, and holds what it sent only as the text received', async () => {
    const answer = await answerTo(json(200, message({ stop_reason: 'refusal', content: [{ type: 'text', text: 'I cannot help' }] })));
    expect(answer).toMatchObject({ status: 'refused', usage: { state: 'known', inputTokens: 12, outputTokens: 34 }, received: 'I cannot help' });
    expect(answer).not.toHaveProperty('text');
  });

  it('joins the text blocks of a reply the checks cannot use as the text received, and has none for a refusal with no text block', async () => {
    const answer = await answerTo(json(200, message({ stop_reason: 'refusal', content: [{ type: 'text', text: 'one ' }, { type: 'thinking', thinking: 't', signature: 's' }, { type: 'text', text: 'two' }] })));
    expect(answer).toMatchObject({ status: 'refused', received: 'one two' });
    expect(await answerTo(json(200, message({ stop_reason: 'refusal', content: undefined })))).not.toHaveProperty('received');
  });

  it.each(['max_tokens', 'model_context_window_exceeded'])('is truncated at %s and carries no text', async (stop) => {
    const answer = await answerTo(json(200, message({ stop_reason: stop })));
    expect(answer).toMatchObject({ status: 'failed', code: 'truncated', received: 'A synthetic answer.' });
    expect(answer).not.toHaveProperty('text');
  });

  it.each([
    ['tool_use as the stop reason', json(200, message({ stop_reason: 'tool_use' }))],
    ['pause_turn', json(200, message({ stop_reason: 'pause_turn' }))],
    ['a tool-use block with end_turn and text beside it', json(200, message({ content: [{ type: 'text', text: 'x' }, { type: 'tool_use', id: 't', name: 'n', input: {} }] }))],
    ['no text block', json(200, message({ content: [{ type: 'thinking', thinking: 't', signature: 's' }] }))],
    ['an empty content', json(200, message({ content: [] }))],
    ['a missing content', json(200, message({ content: undefined }))],
    ['text blocks that are empty', json(200, message({ content: [{ type: 'text', text: '' }] }))],
    ['a missing stop reason', json(200, message({ stop_reason: null }))],
    ['an unknown stop reason', json(200, message({ stop_reason: 'something_new' }))],
    ['a body that is a list', json(200, [])],
    ['a body that is not JSON', raw(200, 'plain text')],
    ['a body without content', json(200, { type: 'message' })],
  ])('is a bad reply for %s, with no text', async (_name, reply) => {
    const answer = await answerTo(reply);
    expect(answer).toMatchObject({ status: 'failed', code: 'bad-reply' });
    expect(answer).not.toHaveProperty('text');
  });

  it('holds the text blocks of a bad reply as the text received, and nothing where there is none', async () => {
    expect(await answerTo(json(200, message({ stop_reason: 'pause_turn' })))).toMatchObject({ code: 'bad-reply', received: 'A synthetic answer.' });
    expect(await answerTo(json(200, message({ content: [] })))).not.toHaveProperty('received');
  });
});

describe('prompt caching', () => {
  type Sent = { system?: unknown; messages: { role: string; content: string }[] };
  const VALUE_REQUEST: ModelRequest = { promptId: 'sample.prompt', version: 1, instructions: 'SENTINEL-INSTRUCTIONS Plan the question.', values: 'SENTINEL-VALUES [[values]]' };
  const body = (): Sent => sent() as unknown as Sent;

  it('sends the instructions as the one system block with the breakpoint and no lifetime for 5m, and the values as the user message', async () => {
    await answerTo(json(200, message()), {}, VALUE_REQUEST);
    expect(body().system).toEqual([{ type: 'text', text: VALUE_REQUEST.instructions, cache_control: { type: 'ephemeral' } }]);
    expect(body().messages).toEqual([{ role: 'user', content: VALUE_REQUEST.values }]);
    expect(JSON.stringify(body().system)).not.toContain('ttl');
  });

  it('names the one hour lifetime when it is chosen', async () => {
    await answerTo(json(200, message()), { cache: { enabled: true, ttl: '1h' } }, VALUE_REQUEST);
    expect((body().system as { cache_control: unknown }[])[0]?.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
  });

  it.each([['5m'], ['1h']] as const)('has only the instructions, never the values, inside the system block, with the lifetime %s', async (ttl) => {
    await answerTo(json(200, message()), { cache: { enabled: true, ttl } }, VALUE_REQUEST);
    expect(JSON.stringify(body().system)).not.toMatch(/SENTINEL-VALUES|\[\[values\]\]/);
    expect(JSON.stringify(body().system)).toContain('SENTINEL-INSTRUCTIONS');
    expect(body().messages[0]?.content).not.toContain('SENTINEL-INSTRUCTIONS');
    expect(body().messages[0]?.content).toContain('SENTINEL-VALUES [[values]]');
  });

  it('sends no system field for a request with no instructions, even with caching on', async () => {
    await answerTo(json(200, message()), {}, { promptId: 'sample.prompt', version: 1, values: 'only values' });
    const text = stub.bodies[0] ?? '';
    expect(text).not.toContain('cache_control');
    expect(text).not.toContain('"system"');
    expect(body().messages).toEqual([{ role: 'user', content: 'only values' }]);
  });

  it('sends no system field and no cache_control anywhere with caching off, and the instructions, a blank line and the values as the user message', async () => {
    await answerTo(json(200, message()), { cache: { enabled: false, ttl: '1h' } }, VALUE_REQUEST);
    const text = stub.bodies[0] ?? '';
    expect(text).not.toContain('cache_control');
    expect(text).not.toContain('"system"');
    expect(body().messages).toEqual([{ role: 'user', content: `${VALUE_REQUEST.instructions}\n\n${VALUE_REQUEST.values}` }]);
  });

  it('sends only the values as the user message with caching off and no instructions', async () => {
    await answerTo(json(200, message()), { cache: { enabled: false, ttl: '5m' } }, { promptId: 'sample.prompt', version: 1, values: 'only values' });
    expect(body().messages).toEqual([{ role: 'user', content: 'only values' }]);
  });

  it('changes nothing else in the request: the model, the limit, the effort, no tools and no sampling parameters', async () => {
    await answerTo(json(200, message()), {}, VALUE_REQUEST);
    expect(Object.keys(sent()).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system']);
    expect(sent()).toMatchObject({ model: 'model-a', max_tokens: 321, output_config: { effort: 'high' } });
  });
});

describe('the usage a reply states', () => {
  it.each([
    ['usage absent', { usage: undefined }],
    ['a decimal count', { usage: { input_tokens: 1.5, output_tokens: 2 } }],
    ['a negative count', { usage: { input_tokens: -1, output_tokens: 2 } }],
    ['one count', { usage: { input_tokens: 3 } }],
    ['a count given as text', { usage: { input_tokens: '3', output_tokens: 2 } }],
  ])('is unknown for %s', async (_name, extra) => {
    expect(await answerTo(json(200, message(extra)))).toMatchObject({ status: 'ok', usage: { state: 'unknown' } });
  });

  it('carries the cache counts of the reply next to the input and output counts', async () => {
    const answer = await answerTo(json(200, message({ usage: { input_tokens: 12, output_tokens: 5, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 } })));
    expect(answer).toMatchObject({ status: 'ok', usage: { state: 'known', inputTokens: 12, outputTokens: 5, cacheReadTokens: 300, cacheWriteTokens: 40 } });
  });

  it.each([
    ['null', { cache_read_input_tokens: null, cache_creation_input_tokens: null }],
    ['absent', {}],
    ['decimals', { cache_read_input_tokens: 1.5, cache_creation_input_tokens: 2.5 }],
    ['negative', { cache_read_input_tokens: -1, cache_creation_input_tokens: -2 }],
    ['text', { cache_read_input_tokens: '3', cache_creation_input_tokens: '4' }],
  ])('leaves out a cache count that is %s, never zero, and keeps the other counts', async (_name, cache) => {
    const answer = await answerTo(json(200, message({ usage: { input_tokens: 12, output_tokens: 5, ...cache } })));
    expect(answer).toMatchObject({ status: 'ok', usage: { state: 'known', inputTokens: 12, outputTokens: 5 } });
    expect(answer).not.toHaveProperty('usage.cacheReadTokens');
    expect(answer).not.toHaveProperty('usage.cacheWriteTokens');
  });

  it('keeps a stated zero as zero, and keeps the cache count that is valid when the other is not', async () => {
    expect(await answerTo(json(200, message({ usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })))).toMatchObject({ usage: { cacheReadTokens: 0, cacheWriteTokens: 0 } });
    const one = await answerTo(json(200, message({ usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 7, cache_creation_input_tokens: null } })));
    expect(one).toMatchObject({ usage: { cacheReadTokens: 7 } });
    expect(one).not.toHaveProperty('usage.cacheWriteTokens');
  });

  it('is carried by a refusal and by a reply cut off at the token limit', async () => {
    const usage = { input_tokens: 12, output_tokens: 256, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 };
    expect(await answerTo(json(200, message({ stop_reason: 'refusal', usage })))).toMatchObject({ status: 'refused', usage: { cacheReadTokens: 300, cacheWriteTokens: 40 } });
    expect(await answerTo(json(200, message({ stop_reason: 'max_tokens', usage })))).toMatchObject({ status: 'failed', code: 'truncated', usage: { cacheReadTokens: 300, cacheWriteTokens: 40 } });
  });
});
