import { HumanMessage } from '@langchain/core/messages';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCallRecorder } from './audited.ts';
import { auditChatModel } from './audited-chat-model.ts';

const TRACING_VARIABLES = ['LANGSMITH_TRACING', 'LANGCHAIN_TRACING_V2', 'LANGSMITH_API_KEY', 'LANGCHAIN_API_KEY'] as const;
const TRACING_HOST = 'api.smith.langchain.com';
const savedFetch = globalThis.fetch;
const savedVariables = Object.fromEntries(TRACING_VARIABLES.map((name) => [name, process.env[name]]));

afterEach(() => {
  globalThis.fetch = savedFetch;
  for (const name of TRACING_VARIABLES) {
    const value = savedVariables[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('the framework tracing the audited chat model does not suppress', () => {
  it('sends a request to the tracing service when the tracing variables are set, which is why a host runs it under a guard', async () => {
    const requested: string[] = [];
    globalThis.fetch = (input) => {
      requested.push(String(input));
      return Promise.reject(new Error('the network is stubbed'));
    };
    process.env['LANGSMITH_TRACING'] = 'true';
    process.env['LANGCHAIN_TRACING_V2'] = 'true';
    const recorder = createCallRecorder({ sink: { record: () => Promise.resolve() }, now: () => '2026-01-02T03:04:05Z', newEventId: () => '00000000-0000-4000-8000-000000000001' });
    const model = auditChatModel(new FakeListChatModel({ responses: ['x'] }), { recorder, context: () => ({ action: 'agent.turn', actorId: 'actor-1', traceId: 'trace-1' }), promptId: 'agent.turn', promptVersion: 1, modelRef: 'model-a' });
    await model.invoke([new HumanMessage('q')]);
    await vi.waitFor(() => expect(requested.some((url) => new URL(url).host === TRACING_HOST)).toBe(true), { timeout: 5000 });
  });
});
