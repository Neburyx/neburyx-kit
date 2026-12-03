import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { BudgetReached, percentileOf, recordingModel } from './recording.ts';
import { REPLAY_MODEL, replayModel, type ReplayAnswer } from './replay.ts';
import type { ModelRequest, TextModel } from './text-model.ts';
import { createFixtureModel, replyKey, type FixtureReply } from './testing/index.ts';

const SIGNAL = new AbortController().signal;
const ask = (values: string, instructions?: string): ModelRequest => ({ promptId: 'test.prompt', version: 1, values, ...(instructions === undefined ? {} : { instructions }) });

function fixtureOf(reply: FixtureReply | ((request: ModelRequest) => FixtureReply)) {
  return createFixtureModel({ replies: { [replyKey('test.prompt', 1)]: reply } });
}

function clockOf(readings: readonly number[]): () => number {
  let index = 0;
  return () => readings[index++] ?? 0;
}

describe('the budget of a recording', () => {
  it('lets the first n calls reach the inner model and refuses the next without calling it', async () => {
    const inner = fixtureOf({ kind: 'ok', text: 'a plan' });
    const recording = recordingModel(inner, 2, () => 0);
    await recording.model.complete(ask('one'), SIGNAL);
    await recording.model.complete(ask('two'), SIGNAL);
    await expect(recording.model.complete(ask('three'), SIGNAL)).rejects.toBeInstanceOf(BudgetReached);
    expect(inner.calls).toHaveLength(2);
    expect(recording.usage().calls).toBe(2);
  });

  it('refuses every call when the budget is zero', async () => {
    const inner = fixtureOf({ kind: 'ok', text: 'a plan' });
    await expect(recordingModel(inner, 0, () => 0).model.complete(ask('one'), SIGNAL)).rejects.toBeInstanceOf(BudgetReached);
    expect(inner.calls).toEqual([]);
  });
});

describe('a call that throws through a recording', () => {
  it('counts as failed with no counts, is kept as a provider-error failure and is rethrown', async () => {
    const boom = new Error('the model broke');
    const inner: TextModel = { complete: () => Promise.reject(boom) };
    const recording = recordingModel(inner, 5, () => 0);
    await expect(recording.model.complete(ask('one'), SIGNAL)).rejects.toBe(boom);
    expect(recording.usage()).toMatchObject({ calls: 1, failed: 1, withoutCounts: 1 });
    expect(recording.answers().get('one')).toEqual({ failure: 'provider-error' });
  });
});

describe('a recorded run and its replay', () => {
  it('replays each kind of answer as it was recorded, with unknown usage and the replay model name', async () => {
    const replies: Record<string, FixtureReply> = { good: { kind: 'ok', text: 'a plan' }, declined: { kind: 'refused' }, slow: { kind: 'failed', code: 'timeout' } };
    const inner = fixtureOf((request) => replies[request.values] ?? { kind: 'failed', code: 'bad-reply' });
    const recording = recordingModel(inner, 10, () => 0);
    for (const question of Object.keys(replies)) await recording.model.complete(ask(question), SIGNAL);
    const replay = replayModel(recording.answers());
    expect(await replay.complete(ask('good'), SIGNAL)).toMatchObject({ status: 'ok', text: 'a plan', model: REPLAY_MODEL, usage: { state: 'unknown' } });
    expect(await replay.complete(ask('declined'), SIGNAL)).toMatchObject({ status: 'refused', usage: { state: 'unknown' } });
    expect(await replay.complete(ask('slow'), SIGNAL)).toMatchObject({ status: 'failed', code: 'timeout', usage: { state: 'unknown' } });
  });

  it('answers a question with no entry as a provider-error failure, and keeps the prompt record of the request', async () => {
    const answer = await replayModel(new Map<string, ReplayAnswer>()).complete(ask('never recorded', 'fixed text'), SIGNAL);
    expect(answer).toMatchObject({ status: 'failed', code: 'provider-error', prompt: { id: 'test.prompt', version: 1 } });
  });

  it('keeps nothing of the request but the question that is its key', async () => {
    const recording = recordingModel(fixtureOf({ kind: 'ok', text: 'a plan' }), 5, () => 0);
    await recording.model.complete(ask('the question', 'INSTRUCTIONS-MARKER'), SIGNAL);
    expect([...recording.answers().keys()]).toEqual(['the question']);
    expect(JSON.stringify([...recording.answers()])).not.toContain('INSTRUCTIONS-MARKER');
  });
});

describe('the usage of a recording', () => {
  it('adds the known counts, counts each call without counts, and reports the median and the 95th percentile of the call times', async () => {
    const replies: FixtureReply[] = [
      { kind: 'ok', text: 'a', usage: { state: 'known', inputTokens: 10, outputTokens: 2, cacheReadTokens: 4 } },
      { kind: 'ok', text: 'b', usage: { state: 'known', inputTokens: 5, outputTokens: 3, cacheWriteTokens: 6 } },
      { kind: 'ok', text: 'c' },
      { kind: 'failed', code: 'timeout' },
    ];
    let next = 0;
    const inner = fixtureOf(() => replies[next++] ?? { kind: 'ok', text: 'x' });
    const recording = recordingModel(inner, 10, clockOf([0, 10, 100, 120, 200, 230, 300, 340]));
    for (const question of ['a', 'b', 'c', 'd']) await recording.model.complete(ask(question), SIGNAL);
    expect(recording.usage()).toEqual({ calls: 4, failed: 1, inputTokens: 15, outputTokens: 5, cacheReadTokens: 4, cacheWriteTokens: 6, withoutCounts: 2, medianMs: 20, p95Ms: 40 });
  });

  it('reports zero times when no call was made', () => {
    expect(recordingModel(fixtureOf({ kind: 'ok', text: 'a' }), 3, () => 0).usage()).toMatchObject({ calls: 0, medianMs: 0, p95Ms: 0 });
    expect(percentileOf([], 0.95)).toBe(0);
  });

  it('takes the percentile by nearest rank', () => {
    expect(percentileOf([40, 10, 30, 20], 0.5)).toBe(20);
    expect(percentileOf([40, 10, 30, 20], 0.95)).toBe(40);
    expect(percentileOf([7], 0.5)).toBe(7);
  });
});

describe('a recorded run with no network and no key', () => {
  it('is recorded and replayed with fetch and the network modules failing and an environment that holds no key', async () => {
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
      const recording = recordingModel(fixtureOf({ kind: 'ok', text: 'offline' }), 3, () => 0);
      await recording.model.complete(ask('the question'), SIGNAL);
      expect(await replayModel(recording.answers()).complete(ask('the question'), SIGNAL)).toMatchObject({ text: 'offline' });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = savedFetch;
      for (const spy of spies) spy.mockRestore();
      Object.assign(process.env, savedEnv);
    }
  });
});
