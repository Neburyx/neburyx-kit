import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { FAILURE_CODES, type ModelRequest } from '../index.ts';
import { DEFAULT_FIXTURE_MODEL, MissingFixtureReplyError, createFixtureModel, replyKey, type FixtureReplies } from './index.ts';

const SIGNAL = new AbortController().signal;
const REQUEST: ModelRequest = { promptId: 'test.prompt', version: 7, instructions: 'Answer the question.', values: 'who is ‹item#1›?' };

describe('a fixture model', () => {
  it('throws a named error naming the id and version when no reply is scripted, and makes none up', async () => {
    const model = createFixtureModel({ replies: { [replyKey('other.prompt', 1)]: { kind: 'ok', text: 't' } } });
    await expect(model.complete(REQUEST, SIGNAL)).rejects.toThrow(new MissingFixtureReplyError('the fixture has no reply for test.prompt@7'));
    await expect(model.complete(REQUEST, SIGNAL)).rejects.toBeInstanceOf(MissingFixtureReplyError);
  });

  it('lists a call it could not answer among the requests it was given', async () => {
    const model = createFixtureModel({ replies: {} });
    await model.complete(REQUEST, SIGNAL).catch(() => undefined);
    expect(model.calls).toEqual([REQUEST]);
  });

  it('answers an ok reply with no usage as unknown usage, the fixture model name and the prompt record of the request', async () => {
    const model = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'ok', text: 'draft plan' } } });
    const answer = await model.complete(REQUEST, SIGNAL);
    expect(answer).toMatchObject({ status: 'ok', text: 'draft plan', usage: { state: 'unknown' }, model: DEFAULT_FIXTURE_MODEL, prompt: { id: 'test.prompt', version: 7 } });
    expect(answer.prompt.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('answers a refused reply without usage as unknown usage', async () => {
    const model = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'refused' } } });
    expect(await model.complete(REQUEST, SIGNAL)).toMatchObject({ status: 'refused', usage: { state: 'unknown' } });
  });

  it('answers known usage, a recorded model name and every failure code as given, with the prompt record and no text', async () => {
    const known = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'ok', text: 't', usage: { state: 'known', inputTokens: 5, outputTokens: 7 }, model: 'model-a' } } });
    expect(await known.complete(REQUEST, SIGNAL)).toMatchObject({ usage: { state: 'known', inputTokens: 5, outputTokens: 7 }, model: 'model-a' });
    for (const code of FAILURE_CODES) {
      const failing = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'failed', code } } });
      const answer = await failing.complete(REQUEST, SIGNAL);
      expect(answer).toMatchObject({ status: 'failed', code, prompt: { id: 'test.prompt', version: 7 } });
      expect('text' in answer).toBe(false);
    }
  });

  it('answers a failed reply with the usage it was given, or unknown usage when none', async () => {
    const usage = { state: 'known', inputTokens: 12, outputTokens: 256 } as const;
    const given = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'failed', code: 'truncated', usage } } });
    expect(await given.complete(REQUEST, SIGNAL)).toMatchObject({ status: 'failed', code: 'truncated', usage });
    const none = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'failed', code: 'truncated' } } });
    expect(await none.complete(REQUEST, SIGNAL)).toMatchObject({ status: 'failed', usage: { state: 'unknown' } });
  });

  it('uses the model name it is given', async () => {
    const model = createFixtureModel({ model: 'stub-model', replies: { [replyKey('test.prompt', 7)]: { kind: 'ok', text: 't' } } });
    expect(await model.complete(REQUEST, SIGNAL)).toMatchObject({ model: 'stub-model' });
  });

  it('holds a different hash for different fixed instructions, and one hash whatever the values', async () => {
    const model = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'ok', text: 't' } } });
    const base = (await model.complete(REQUEST, SIGNAL)).prompt.sha256;
    expect((await model.complete({ ...REQUEST, values: 'someone else' }, SIGNAL)).prompt.sha256).toBe(base);
    expect((await model.complete({ ...REQUEST, instructions: 'Answer differently.' }, SIGNAL)).prompt.sha256).not.toBe(base);
  });

  it('lists the requests it was given, in order, and calls a reply given as a function with the request', async () => {
    const seen: ModelRequest[] = [];
    const replies: FixtureReplies = { [replyKey('test.summary', 1)]: (request) => (seen.push(request), { kind: 'ok', text: `summary of ${request.values}` }) };
    const model = createFixtureModel({ replies });
    const first: ModelRequest = { promptId: 'test.summary', version: 1, values: '‹item#1›' };
    const second: ModelRequest = { promptId: 'test.summary', version: 1, values: '‹item#2›' };
    expect(await model.complete(first, SIGNAL)).toMatchObject({ text: 'summary of ‹item#1›' });
    await model.complete(second, SIGNAL);
    expect(model.calls).toEqual([first, second]);
    expect(seen).toEqual([first, second]);
  });
});

describe('a fixture model with no network and no key', () => {
  it('answers with fetch and the network modules failing, and with an environment that holds no key', async () => {
    const refuse = (): never => {
      throw new Error('the network was used');
    };
    const spies = [vi.spyOn(http, 'request').mockImplementation(refuse), vi.spyOn(https, 'request').mockImplementation(refuse), vi.spyOn(net, 'connect').mockImplementation(refuse), vi.spyOn(net, 'createConnection').mockImplementation(refuse)];
    const savedFetch = globalThis.fetch;
    const savedEnv = { ...process.env };
    globalThis.fetch = () => {
      throw new Error('the network was used');
    };
    for (const name of Object.keys(process.env)) delete process.env[name];
    try {
      const model = createFixtureModel({ replies: { [replyKey('test.prompt', 7)]: { kind: 'ok', text: 'offline' } } });
      expect(await model.complete(REQUEST, SIGNAL)).toMatchObject({ status: 'ok', text: 'offline' });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = savedFetch;
      for (const spy of spies) spy.mockRestore();
      Object.assign(process.env, savedEnv);
    }
  });
});
