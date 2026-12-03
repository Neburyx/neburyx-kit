import type { ModelRequest } from '@neburyx-kit/llm-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAnthropicModel } from './anthropic.ts';
import { createLocalModel } from './local.ts';
import { completion, json, message, startLocalStub, type LocalStub } from './testing/index.ts';

const KEY = ['generated', 'credential', '4711'].join('-');
const REQUEST: ModelRequest = { promptId: 'sample.prompt', version: 1, instructions: 'Answer.', values: 'a value' };
const SIGNAL = (): AbortSignal => new AbortController().signal;

let destination: LocalStub;
let elsewhere: LocalStub;
beforeAll(async () => {
  destination = await startLocalStub();
  elsewhere = await startLocalStub();
});
afterAll(async () => {
  await destination.close();
  await elsewhere.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const stub of [destination, elsewhere]) {
    stub.bodies.length = 0;
    stub.headers.length = 0;
  }
});

const anthropic = (): ReturnType<typeof createAnthropicModel> => createAnthropicModel({ model: 'model-a', baseUrl: destination.baseUrl, credential: () => KEY, limits: { timeoutMs: 1_000, maxRetries: 0, maxTokens: 64, effort: 'low' }, cache: { enabled: true, ttl: '5m' } });
const local = (): ReturnType<typeof createLocalModel> => createLocalModel({ baseUrl: destination.baseUrl, model: 'local-model', limits: { timeoutMs: 1_000, maxTokens: 64 } });

describe.each([
  ['Anthropic', anthropic, () => json(200, message())],
  ['local-server', local, () => json(200, completion())],
] as const)('the %s adapter', (_name, build, okReply) => {
  it('sends to the host destination only, even with the SDK settings for another destination in the environment', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', elsewhere.baseUrl);
    vi.stubEnv('ANTHROPIC_API_URL', elsewhere.baseUrl);
    vi.stubEnv('OPENAI_BASE_URL', elsewhere.baseUrl);
    destination.reply = okReply();
    expect((await build().complete(REQUEST, SIGNAL())).status).toBe('ok');
    expect(destination.bodies).toHaveLength(1);
    expect(elsewhere.bodies).toHaveLength(0);
  });

  it('follows no redirect to another destination, and answers unreachable', async () => {
    destination.reply = (response) => {
      response.writeHead(307, { location: `${elsewhere.baseUrl}/v1/messages` });
      response.end();
    };
    expect(await build().complete(REQUEST, SIGNAL())).toMatchObject({ status: 'failed', code: 'unreachable' });
    expect(elsewhere.bodies).toHaveLength(0);
  });
});
