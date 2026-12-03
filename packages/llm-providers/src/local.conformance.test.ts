import { CONFORMANCE_CASES, type ConformanceScenario } from '@neburyx-kit/llm-runtime/testing';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { createLocalModel } from './local.ts';
import { completion, json, startLocalStub, type LocalStub, type StubReply } from './testing/index.ts';

const LOCAL_SCENARIOS: Readonly<Record<ConformanceScenario, StubReply>> = {
  'ok-known-usage': json(200, completion()),
  'ok-unknown-usage': json(200, completion({ usage: undefined })),
  refused: json(200, completion({}, { refusal: 'I cannot help with that.', content: '' })),
  timeout: () => undefined,
  'rate-limited': json(429, { error: { type: 'rate_limit_error', message: 'slow down' } }),
  rejected: json(401, { error: { type: 'authentication_error', message: 'no' } }),
  'provider-error': json(500, { error: { type: 'server_error', message: 'broken' } }),
  unreachable: (response) => response.destroy(),
  'bad-reply': json(200, { unexpected: true }),
  truncated: json(200, { ...completion(), choices: [{ index: 0, finish_reason: 'length', message: { role: 'assistant', content: 'cut' } }] }),
  'model-asks-for-a-tool': json(200, { ...completion(), choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] } }] }),
};

let stub: LocalStub;
beforeAll(async () => {
  stub = await startLocalStub();
});
afterAll(() => stub.close());

describe('the conformance cases on the local-server text adapter, over the stub', () => {
  describe.each(CONFORMANCE_CASES)('$name', (conformanceCase) => {
    it('passes', async () => {
      await conformanceCase.run({
        model: createLocalModel({ baseUrl: stub.baseUrl, model: 'local-model', limits: { timeoutMs: 1000, maxTokens: 512 } }),
        arrange: (scenario) => {
          stub.reply = LOCAL_SCENARIOS[scenario];
        },
      });
    });
  });
});
