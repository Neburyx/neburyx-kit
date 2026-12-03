import type { ModelAnswer, ModelRequest } from '@neburyx-kit/llm-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAnthropicModel, type AnthropicModelOptions } from './anthropic.ts';
import type { ProviderFailure } from './reply.ts';
import { json, message, refusedUrl, startLocalStub, startPlainStub, type LocalStub, type StubReply } from './testing/index.ts';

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
});

const raw =
  (status: number, text: string, headers: Record<string, string> = {}): StubReply =>
  (response) => {
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(text);
  };
const apiError = (type: unknown): unknown => ({ type: 'error', error: { type, message: 'SENTINEL-BODY' } });

const options = (extra: Partial<AnthropicModelOptions> = {}, limits: Partial<AnthropicModelOptions['limits']> = {}): AnthropicModelOptions => ({
  model: 'model-a',
  baseUrl: stub.baseUrl,
  credential: () => KEY,
  limits: { timeoutMs: 2_000, maxRetries: 0, maxTokens: 321, effort: 'high', ...limits },
  cache: { enabled: true, ttl: '5m' },
  ...extra,
});

async function answerTo(reply: StubReply, extra: Partial<AnthropicModelOptions> = {}, limits: Partial<AnthropicModelOptions['limits']> = {}, signal: AbortSignal = SIGNAL): Promise<ModelAnswer> {
  stub.reply = reply;
  return createAnthropicModel(options(extra, limits)).complete(REQUEST, signal);
}

async function failureOf(reply: StubReply, limits: Partial<AnthropicModelOptions['limits']> = {}, extra: Partial<AnthropicModelOptions> = {}): Promise<{ answer: ModelAnswer; records: ProviderFailure[] }> {
  const records: ProviderFailure[] = [];
  const answer = await answerTo(reply, { ...extra, onFailure: (record) => void records.push(record) }, limits);
  return { answer, records };
}

describe('credential handling', () => {
  it.each([
    ['absent', () => undefined],
    ['empty', () => ''],
    ['blank', () => '   '],
    ['a function that throws', () => { throw new Error('PRIVATE-PATH'); }],
    ['a promise that rejects', () => Promise.reject(new Error('PRIVATE-PATH'))],
  ])('makes no request for a credential that is %s and answers rejected with unknown usage and no text of the reason', async (_name, credential) => {
    const { answer, records } = await failureOf(json(200, message()), {}, { credential });
    expect(answer).toMatchObject({ status: 'failed', code: 'rejected', usage: { state: 'unknown' } });
    expect(JSON.stringify(answer)).not.toMatch(/PRIVATE-PATH/);
    expect(stub.bodies).toHaveLength(0);
    expect(records).toEqual([{ code: 'rejected' }]);
  });

  it('sends a credential whose value is the word timeout, as any nonblank key', async () => {
    const { answer } = await failureOf(json(200, message()), {}, { credential: () => 'timeout' });
    expect(answer.status).toBe('ok');
    expect(stub.headers.map((headers) => headers['authorization'])).toEqual(['Bearer timeout']);
  });

  it('sends under the path prefix of the base URL, with no double slash', async () => {
    const answer = await answerTo(json(200, message()), { baseUrl: `${stub.baseUrl}/llm/` });
    expect(answer.status).toBe('ok');
    expect(stub.urls.map((url) => url.split('?')[0])).toEqual(['/llm/v1/messages']);
  });

  it('reads the credential at each call, so a changed or removed one takes effect on the next call', async () => {
    let current: string | undefined = 'first-credential';
    stub.reply = json(200, message());
    const model = createAnthropicModel(options({ credential: () => current }));
    await model.complete(REQUEST, SIGNAL);
    current = 'second-credential';
    await model.complete(REQUEST, SIGNAL);
    current = undefined;
    const removed = await model.complete(REQUEST, SIGNAL);
    expect(stub.headers.map((headers) => headers['authorization'])).toEqual(['Bearer first-credential', 'Bearer second-credential']);
    expect(removed).toMatchObject({ status: 'failed', code: 'rejected' });
  });
});

describe('failures of the service', () => {
  it.each([
    [401, 'rejected'],
    [403, 'rejected'],
    [429, 'rate-limited'],
    [500, 'provider-error'],
    [529, 'provider-error'],
    [400, 'provider-error'],
    [404, 'provider-error'],
    [422, 'provider-error'],
  ])('maps status %i to %s after one request with no retries, with unknown usage and no text of the reply or the credential', async (status, code) => {
    const answer = await answerTo(json(status, apiError('x')));
    expect(answer).toMatchObject({ status: 'failed', code, usage: { state: 'unknown' } });
    expect(stub.bodies).toHaveLength(1);
    expect(JSON.stringify(answer)).not.toMatch(/SENTINEL-BODY|a synthetic view/);
    expect(JSON.stringify(answer)).not.toContain(KEY);
  });

  it('answers unreachable when the connection is refused or destroyed, and when the service redirects', async () => {
    const refused = await createAnthropicModel(options({ baseUrl: await refusedUrl() })).complete(REQUEST, SIGNAL);
    expect(refused).toMatchObject({ status: 'failed', code: 'unreachable' });
    expect(await answerTo((response) => response.destroy())).toMatchObject({ status: 'failed', code: 'unreachable' });
    const target = await startPlainStub(json(200, message()));
    stub.bodies.length = 0;
    const redirected = await answerTo((response) => {
      response.writeHead(307, { location: `${target.baseUrl}/v1/messages` });
      response.end();
    });
    await target.close();
    expect(redirected).toMatchObject({ status: 'failed', code: 'unreachable' });
  });

  it('reports a refused redirect as the reason redirect-refused, with no target, and a dropped connection with no reason', async () => {
    const target = await startPlainStub(json(200, message()));
    const redirected = await failureOf((response) => {
      response.writeHead(307, { location: `${target.baseUrl}/v1/messages?secret=REDIRECT-QUERY` });
      response.end();
    });
    await target.close();
    expect(redirected.records).toEqual([{ code: 'unreachable', reason: 'redirect-refused' }]);
    expect(JSON.stringify(redirected)).not.toMatch(/REDIRECT-QUERY|127\.0\.0\.1/);
    expect((await failureOf((response) => response.destroy())).records).toEqual([{ code: 'unreachable' }]);
  });
});

describe('retries and time', () => {
  it('tries again as often as the configuration says, and answers when a later try succeeds', async () => {
    let count = 0;
    const answer = await answerTo(
      (response, request) => {
        count += 1;
        if (count <= 2) raw(500, JSON.stringify(apiError('api_error')), { 'retry-after-ms': '1' })(response, request);
        else json(200, message())(response, request);
      },
      {},
      { maxRetries: 2 },
    );
    expect(answer.status).toBe('ok');
    expect(stub.bodies).toHaveLength(3);
  });

  it('gives rate-limited after the last try when every try is limited', async () => {
    const answer = await answerTo(raw(429, JSON.stringify(apiError('rate_limit_error')), { 'retry-after-ms': '1' }), {}, { maxRetries: 2 });
    expect(answer).toMatchObject({ code: 'rate-limited' });
    expect(stub.bodies).toHaveLength(3);
  });

  it('tells the service the configured timeout, and never retries by the library default', async () => {
    await answerTo(json(500, apiError('api_error')), {}, { timeoutMs: 7_000, maxRetries: 0 });
    expect(stub.bodies).toHaveLength(1);
    expect(stub.headers[0]?.['x-stainless-timeout']).toBe('7');
  });

  it('answers timeout within the configured timeout when the service never replies', async () => {
    const started = Date.now();
    const answer = await answerTo(() => undefined, {}, { timeoutMs: 1_000 });
    expect(answer).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('answers timeout when the headers arrive and the body never finishes', async () => {
    const started = Date.now();
    const answer = await answerTo(
      (response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.write('{"id":');
      },
      {},
      { timeoutMs: 1_000 },
    );
    expect(answer).toMatchObject({ status: 'failed', code: 'timeout', usage: { state: 'unknown' } });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('holds one deadline over the retries: a service that never replies is one request and one timeout, not three', async () => {
    const started = Date.now();
    const answer = await answerTo(() => undefined, {}, { timeoutMs: 1_000, maxRetries: 2 });
    expect(answer).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(stub.bodies).toHaveLength(1);
  });

  it('answers timeout and stops waiting when the caller aborts', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    expect(await answerTo(() => undefined, {}, { timeoutMs: 60_000 }, controller.signal)).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('answers timeout within the configured timeout when the credential source never settles, with no request', async () => {
    const started = Date.now();
    const answer = await answerTo(json(200, message()), { credential: () => new Promise<string>(() => undefined) }, { timeoutMs: 500 });
    expect(answer).toMatchObject({ status: 'failed', code: 'timeout', usage: { state: 'unknown' } });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(stub.bodies).toHaveLength(0);
  });

  it('answers timeout at once for an already aborted signal and a credential source that never settles', async () => {
    const controller = new AbortController();
    controller.abort();
    const started = Date.now();
    expect(await answerTo(json(200, message()), { credential: () => new Promise<string>(() => undefined) }, { timeoutMs: 60_000 }, controller.signal)).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(stub.bodies).toHaveLength(0);
  });

  it('answers timeout when the caller aborts while the credential is being read', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    const answer = await answerTo(json(200, message()), { credential: () => new Promise<string>(() => undefined) }, { timeoutMs: 60_000 }, controller.signal);
    expect(answer).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(stub.bodies).toHaveLength(0);
  });

  it('answers timeout at once for a signal that is already aborted, without a request', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await answerTo(json(200, message()), {}, {}, controller.signal)).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(stub.bodies).toHaveLength(0);
  });
});

describe('the failure report', () => {
  it.each([
    [401, 'authentication_error', 'rejected'],
    [429, 'rate_limit_error', 'rate-limited'],
    [500, 'api_error', 'provider-error'],
  ])('holds the code, the status %i and the error type once, after the last retry', async (status, type, code) => {
    const { records } = await failureOf(raw(status, JSON.stringify(apiError(type)), { 'retry-after-ms': '1' }), { maxRetries: 1 });
    expect(records).toEqual([{ code, status, errorType: type }]);
  });

  it.each([
    ['a body that is not JSON', raw(400, 'SENTINEL-BODY not json')],
    ['a body with no error type', json(400, { type: 'error', error: { message: 'SENTINEL-BODY' } })],
    ['a type that is not text', json(400, apiError(7))],
    ['a type with a space', json(400, apiError('bad type'))],
    ['a type with a digit', json(400, apiError('error1'))],
    ['a type longer than 64 characters', json(400, apiError('a'.repeat(65)))],
  ])('holds status 400 and the type unrecognized for %s', async (_name, reply) => {
    expect((await failureOf(reply)).records).toEqual([{ code: 'provider-error', status: 400, errorType: 'unrecognized' }]);
  });

  it('accepts a type of 64 letters and underscores', async () => {
    const type = 'a_'.repeat(32);
    expect((await failureOf(json(400, apiError(type)))).records).toEqual([{ code: 'provider-error', status: 400, errorType: type }]);
  });

  it('holds the code only when no reply arrived or its body was not parsed', async () => {
    const unparsed = await failureOf(raw(200, 'not json at all'));
    expect(unparsed.records).toEqual([{ code: 'bad-reply' }]);
    expect(unparsed.answer).toMatchObject({ status: 'failed', code: 'bad-reply' });
    expect((await failureOf(json(200, message()), {}, { credential: () => undefined })).records).toEqual([{ code: 'rejected' }]);
    expect((await failureOf(() => undefined, { timeoutMs: 1_000 })).records).toEqual([{ code: 'timeout' }]);
  });

  it('holds status 200 and no type for a reply the adapter cannot use or one cut off at the token limit', async () => {
    expect((await failureOf(json(200, message({ content: 'x' })))).records).toEqual([{ code: 'bad-reply', status: 200 }]);
    expect((await failureOf(json(200, message({ stop_reason: 'max_tokens' })))).records).toEqual([{ code: 'truncated', status: 200 }]);
  });

  it('is not called for an ok or a refused reply, and a throwing report leaves the answer as it was', async () => {
    expect((await failureOf(json(200, message()))).records).toEqual([]);
    expect((await failureOf(json(200, message({ stop_reason: 'refusal' })))).records).toEqual([]);
    const answer = await answerTo(json(500, apiError('api_error')), { onFailure: () => { throw new Error('SENTINEL-THROW'); } });
    expect(answer).toMatchObject({ status: 'failed', code: 'provider-error' });
  });

  it('holds only the fields code, status and errorType, and no sentinel', async () => {
    const { records } = await failureOf(json(500, apiError('api_error')));
    expect(Object.keys(records[0] ?? {}).sort()).toEqual(['code', 'errorType', 'status']);
    expect(JSON.stringify(records)).not.toMatch(/SENTINEL|a synthetic view/);
    expect(JSON.stringify(records)).not.toContain(KEY);
  });
});

describe('the usage of a failed answer', () => {
  const KNOWN = { state: 'known', inputTokens: 12, outputTokens: 256 };
  const figures = { usage: { input_tokens: 12, output_tokens: 256 } };

  it.each(['max_tokens', 'model_context_window_exceeded'])('is the figures of the reply for a %s stop, with code truncated and no text', async (stop) => {
    const answer = await answerTo(json(200, message({ stop_reason: stop, ...figures })));
    expect(answer).toMatchObject({ status: 'failed', code: 'truncated', usage: KNOWN });
    expect(answer).not.toHaveProperty('text');
  });

  it.each([
    ['an unknown content block', { content: [{ type: 'tool_use', id: 't', name: 'n', input: {} }] }],
    ['no text', { content: [] }],
    ['an unexpected stop reason', { stop_reason: 'pause_turn' }],
    ['content that is not a list', { content: 'x' }],
  ])('is the figures of the reply for a bad reply with %s', async (_name, extra) => {
    expect(await answerTo(json(200, message({ ...figures, ...extra })))).toMatchObject({ status: 'failed', code: 'bad-reply', usage: KNOWN });
  });

  it.each([
    ['usage absent', { usage: undefined }],
    ['a decimal count', { usage: { input_tokens: 1.5, output_tokens: 2 } }],
    ['a negative count', { usage: { input_tokens: -1, output_tokens: 2 } }],
    ['one count', { usage: { input_tokens: 3 } }],
    ['a count given as text', { usage: { input_tokens: '3', output_tokens: 2 } }],
  ])('is unknown for a truncated reply with %s', async (_name, extra) => {
    expect(await answerTo(json(200, message({ stop_reason: 'max_tokens', ...extra })))).toMatchObject({ status: 'failed', code: 'truncated', usage: { state: 'unknown' } });
  });

  it.each([['a list', '[1,2]'], ['null', 'null'], ['text', '"text"']])('is unknown for a 200 body that is %s', async (_name, text) => {
    expect(await answerTo(raw(200, text))).toMatchObject({ status: 'failed', code: 'bad-reply', usage: { state: 'unknown' } });
  });

  it('is unknown for a body that is not JSON, for an error body that states usage, for a timeout and for a destroyed connection, and kept for a refusal and an ok reply', async () => {
    expect(await answerTo(raw(200, 'not json at all'))).toMatchObject({ status: 'failed', usage: { state: 'unknown' } });
    expect(await answerTo(json(500, { type: 'error', error: { type: 'api_error', message: 'm' }, usage: { input_tokens: 9, output_tokens: 9 } }))).toMatchObject({ status: 'failed', code: 'provider-error', usage: { state: 'unknown' } });
    expect(await answerTo(() => undefined, {}, { timeoutMs: 300 })).toMatchObject({ status: 'failed', code: 'timeout', usage: { state: 'unknown' } });
    expect(await answerTo((response) => response.destroy())).toMatchObject({ status: 'failed', code: 'unreachable', usage: { state: 'unknown' } });
    expect(await answerTo(json(200, message({ stop_reason: 'refusal' })))).toMatchObject({ status: 'refused', usage: { state: 'known', inputTokens: 12, outputTokens: 34 } });
    expect(await answerTo(json(200, message()))).toMatchObject({ status: 'ok', usage: { state: 'known', inputTokens: 12, outputTokens: 34 } });
  });
});
