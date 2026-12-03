/* eslint-disable no-console -- the test checks that the recorder restores the console */
import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { applyTracingSetting, createCheckedAnswer, runAgent, type AgentRun, type ToolDispatch } from './index.ts';
import { isTracingVariable, resetTracingGuardForTest } from './framework-guard.ts';
import { runNoTracingEgressTurn } from './testing/index.ts';
import { answerOffer, baseOptions, controlOf, readOffer } from '../test-support/loop-fixtures.ts';

const ENDPOINT = 'https://tracing.example.test';
const QUESTION_CANARY = 'canary-question-9c41';
const OPERATOR: Readonly<Record<string, string>> = {
  LANGSMITH_TRACING: 'true',
  LANGSMITH_API_KEY: 'ls-test-key',
  LANGSMITH_ENDPOINT: ENDPOINT,
  LANGSMITH_PROJECT: 'cases',
  LANGSMITH_RUNS_ENDPOINTS: `[{"api_url":"${ENDPOINT}"}]`,
  LANGCHAIN_TRACING_V2: 'true',
  LANGCHAIN_API_KEY: 'lc-test-key',
  LANGCHAIN_ENDPOINT: 'https://api.smith.langchain.com',
  LANGCHAIN_VERBOSE: 'true',
};

afterEach(resetTracingGuardForTest);

/** One complete tool turn on an in-memory stub model: a read, then the answer through the checked tool. */
async function turn(): Promise<AgentRun> {
  const model = fakeModel()
    .respondWithTools([{ name: 'read_items', args: {} }])
    .respondWithTools([{ name: 'answer', args: { text: 'one item' } }])
    .respond(new AIMessage('Done.'));
  const answer = createCheckedAnswer((args) => Promise.resolve({ accepted: true as const, value: String(args['text']) }));
  const dispatch: ToolDispatch = (request, control) => (request.name === 'answer' ? answer.handle(request, control) : Promise.resolve('1 item'));
  return runAgent({ ...baseOptions(controlOf()), user: QUESTION_CANARY, model, tools: [readOffer, answerOffer], dispatch });
}

const egress = (variables: Readonly<Record<string, string>>, optIn: boolean, when: 'before' | 'after' = 'before') => runNoTracingEgressTurn({ variables, apply: () => void applyTracingSetting(optIn), turn, when });

describe('a complete tool turn that sends no trace and logs no payload', () => {
  it('makes no request and writes no line with the setting off, though the variables are set', async () => {
    const seen = await egress(OPERATOR, false);
    expect(seen.result.end).toBe('answered');
    expect(seen.requests).toEqual([]);
    expect(seen.logged).toEqual([]);
  });

  it('makes none when the variables are set after the start, with the setting off', async () => {
    const seen = await egress(OPERATOR, false, 'after');
    expect(seen.result.end).toBe('answered');
    expect(seen.requests).toEqual([]);
    expect(seen.logged).toEqual([]);
  });

  it('makes none when the setting is on and the operator has set no variables', async () => {
    const seen = await egress({}, true);
    expect(seen.requests).toEqual([]);
    expect(seen.logged).toEqual([]);
  });

  it('makes none when the setting is on and the endpoint is not set, whatever else is', async () => {
    const { LANGSMITH_ENDPOINT: _endpoint, ...withoutEndpoint } = OPERATOR;
    const seen = await egress(withoutEndpoint, true);
    expect(seen.requests).toEqual([]);
  });

  it('makes none when only the older LANGCHAIN_* names are set, even with the setting on', async () => {
    const seen = await egress({ LANGCHAIN_TRACING_V2: 'true', LANGCHAIN_API_KEY: 'lc-test-key', LANGCHAIN_ENDPOINT: 'https://api.smith.langchain.com' }, true);
    expect(seen.requests).toEqual([]);
  });
});

describe('the test itself', () => {
  it('sees a trace sent to the endpoint when the setting is on and the required variables are set, so it detects egress', async () => {
    const seen = await egress(OPERATOR, true);
    expect(seen.result.end).toBe('answered');
    expect(seen.requests.length).toBeGreaterThan(0);
    expect(seen.requests.some((url) => url.includes('/runs'))).toBe(true);
  });

  it('leaves a variable the turn sets that is not a tracing variable as the turn left it, and refuses one in the variables it is given', async () => {
    const seen = await runNoTracingEgressTurn({ variables: { LANGCHAIN_VERBOSE: 'true' }, turn: () => Promise.resolve(void (process.env['TURN_SET_ME'] = 'set')) });
    expect(seen.logged).toEqual([]);
    expect(process.env['TURN_SET_ME']).toBe('set');
    delete process.env['TURN_SET_ME'];
    await expect(runNoTracingEgressTurn({ variables: { SOME_OTHER: 'x' }, turn: () => Promise.resolve(1) })).rejects.toThrow('SOME_OTHER');
  });

  const doors = () => {
    const http = process.getBuiltinModule('node:http');
    const https = process.getBuiltinModule('node:https');
    return { fetch: globalThis.fetch, log: console.log, stdout: process.stdout.write, stderr: process.stderr.write, httpRequest: http.request, httpGet: http.get, httpsRequest: https.request, httpsGet: https.get };
  };

  it('records a request through each door and a line through each channel, and puts every one back', async () => {
    const before = doors();
    const environment = { ...process.env };
    const seen = await runNoTracingEgressTurn({
      variables: { LANGCHAIN_VERBOSE: 'true' },
      turn: async () => {
        await fetch('https://one.example.test/a');
        console.log('a payload');
        process.stdout.write('to stdout');
        process.stderr.write('to stderr', () => void 0);
        for (const name of ['node:http', 'node:https'] as const) {
          for (const door of ['request', 'get'] as const) expect(() => process.getBuiltinModule(name)[door]('https://two.example.test/b')).toThrow('no network');
        }
        return 'done';
      },
    });
    expect(seen).toMatchObject({ result: 'done', logged: ['a payload', 'to stdout', 'to stderr'] });
    expect(seen.requests).toEqual(['https://one.example.test/a', ...Array<string>(4).fill('https://two.example.test/b')]);
    expect(doors()).toEqual(before);
    expect({ ...process.env }).toEqual(environment);
  });

  it('puts every one back when the turn rejects, and passes the rejection on', async () => {
    const before = doors();
    await expect(runNoTracingEgressTurn({ variables: { LANGCHAIN_VERBOSE: 'true' }, turn: () => Promise.reject(new Error('the turn failed')) })).rejects.toThrow('the turn failed');
    expect(doors()).toEqual(before);
    expect(process.env['LANGCHAIN_VERBOSE']).toBeUndefined();
  });

  it('leaves the guard as the host had set it: an opt-in applied before the helper is still on afterwards', async () => {
    Object.assign(process.env, { LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'ls-test-key', LANGSMITH_ENDPOINT: ENDPOINT, LANGCHAIN_VERBOSE: 'true' });
    expect(applyTracingSetting(true).state).toBe('on');
    await runNoTracingEgressTurn({ variables: {}, turn: () => Promise.resolve(1) });
    expect(Object.keys(process.env).filter(isTracingVariable).sort()).toEqual(['LANGSMITH_API_KEY', 'LANGSMITH_ENDPOINT', 'LANGSMITH_TRACING']);
    expect(applyTracingSetting(true)).toMatchObject({ state: 'on', found: ['LANGCHAIN_VERBOSE', 'LANGSMITH_API_KEY', 'LANGSMITH_ENDPOINT', 'LANGSMITH_TRACING'] });
  });
});
