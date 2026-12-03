import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAuditEvent, type AuditEvent, type AuditSink } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { createAuditedModelCall } from '../audited.ts';
import type { ModelAnswer, TextModel } from '../text-model.ts';
import { CONFORMANCE_CASES, CONFORMANCE_SCENARIOS, type ConformanceCase, type ConformanceRig } from './conformance.ts';
import { createScenarioRig } from './scenario-rig.ts';
import type { FixtureReply } from './fixture.ts';

async function failedCases(rig: ConformanceRig, cases: readonly ConformanceCase[] = CONFORMANCE_CASES): Promise<string[]> {
  const failed: string[] = [];
  for (const conformanceCase of cases) {
    try {
      await conformanceCase.run(rig);
    } catch {
      failed.push(conformanceCase.name);
    }
  }
  return failed;
}

const ALL = CONFORMANCE_SCENARIOS.map((scenario) => `scenario ${scenario}`);
const FAILURES = ['timeout', 'rate-limited', 'rejected', 'provider-error', 'unreachable', 'bad-reply', 'truncated', 'model-asks-for-a-tool'].map((scenario) => `scenario ${scenario}`);

const changing =
  (change: (answer: ModelAnswer) => ModelAnswer) =>
  (model: TextModel): TextModel => ({ complete: async (request, signal) => change(await model.complete(request, signal)) });

describe('the conformance suite', () => {
  it('covers every scenario, once', () => {
    const names = CONFORMANCE_CASES.map((conformanceCase) => conformanceCase.name);
    for (const scenario of CONFORMANCE_SCENARIOS) expect(names).toContain(`scenario ${scenario}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it('imports no test runner', () => {
    const text = readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), 'conformance.ts'), 'utf8');
    expect(text).not.toMatch(/from\s+['"]vitest['"]|from\s+['"]jest['"]|node:test/);
  });

  it.each(CONFORMANCE_CASES)('passes for the in-memory adapter: $name', async (conformanceCase) => {
    await conformanceCase.run(createScenarioRig());
  });

  it('runs a case a fork adds under the same rig', async () => {
    const added: ConformanceCase = { name: 'a fork case', run: async (rig) => void (await rig.model.complete({ promptId: 'conformance', version: 1, values: 'x' }, new AbortController().signal)) };
    expect(await failedCases(createScenarioRig(), [...CONFORMANCE_CASES, added])).toEqual([]);
  });
});

describe('the conformance suite on an adapter that is wrong', () => {
  it('fails an unknown usage that is reported as zeros', async () => {
    const zeros = changing((answer) => (answer.status === 'ok' && answer.usage.state === 'unknown' ? { ...answer, usage: { state: 'known', inputTokens: 0, outputTokens: 0 } } : answer));
    expect(await failedCases(createScenarioRig({ wrap: zeros }))).toEqual(['scenario ok-unknown-usage']);
  });

  it('fails a failure that carries no usage at all, and passes one that carries a known usage', async () => {
    const without = changing((answer) => {
      if (answer.status !== 'failed') return answer;
      const { usage: _usage, ...rest } = answer;
      return rest;
    });
    expect(await failedCases(createScenarioRig({ wrap: without }))).toEqual(FAILURES);
    const known: FixtureReply = { kind: 'failed', code: 'truncated', usage: { state: 'known', inputTokens: 12, outputTokens: 256 } };
    expect(await failedCases(createScenarioRig({ overrides: { truncated: known } }))).toEqual([]);
  });

  it('fails a refusal that carries no usage', async () => {
    const without = changing((answer) => {
      if (answer.status !== 'refused') return answer;
      const { usage: _usage, ...rest } = answer;
      return rest as unknown as ModelAnswer;
    });
    expect(await failedCases(createScenarioRig({ wrap: without }))).toEqual(['scenario refused']);
  });

  it('fails a failure with a wrong code', async () => {
    const wrong = changing((answer) => (answer.status === 'failed' && answer.code === 'timeout' ? { ...answer, code: 'unreachable' } : answer));
    expect(await failedCases(createScenarioRig({ wrap: wrong }))).toEqual(['scenario timeout']);
  });

  it('fails an answer whose prompt record differs from the request', async () => {
    const other = changing((answer) => ({ ...answer, prompt: { ...answer.prompt, sha256: 'd'.repeat(64) } }));
    expect(await failedCases(createScenarioRig({ wrap: other }))).toEqual(ALL);
  });

  it('fails an answer with no prompt record', async () => {
    const none = changing((answer) => {
      const { prompt: _prompt, ...rest } = answer;
      return rest as unknown as ModelAnswer;
    });
    expect(await failedCases(createScenarioRig({ wrap: none }))).toEqual(ALL);
  });

  it('fails a failure that holds text', async () => {
    const text = changing((answer) => (answer.status === 'failed' ? ({ ...answer, text: 'a plan' } as unknown as ModelAnswer) : answer));
    expect(await failedCases(createScenarioRig({ wrap: text }))).toEqual(FAILURES);
  });

  it('fails a failure whose usage is not whole non-negative counts', async () => {
    const odd: FixtureReply = { kind: 'failed', code: 'truncated', usage: { state: 'known', inputTokens: 1.5, outputTokens: 2 } };
    expect(await failedCases(createScenarioRig({ overrides: { truncated: odd } }))).toEqual(['scenario truncated']);
  });

  it('passes a known usage with cache counts, and fails one whose cache count is not a whole non-negative number', async () => {
    const withCache: FixtureReply = { kind: 'ok', text: 'a plan', usage: { state: 'known', inputTokens: 12, outputTokens: 34, cacheReadTokens: 300, cacheWriteTokens: 40 } };
    expect(await failedCases(createScenarioRig({ overrides: { 'ok-known-usage': withCache } }))).toEqual([]);
    const odd: FixtureReply = { kind: 'ok', text: 'a plan', usage: { state: 'known', inputTokens: 12, outputTokens: 34, cacheReadTokens: -1 } };
    expect(await failedCases(createScenarioRig({ overrides: { 'ok-known-usage': odd } }))).toEqual(['scenario ok-known-usage']);
  });

  it('fails a tool request that is returned as text', async () => {
    const rig = createScenarioRig({ overrides: { 'model-asks-for-a-tool': { kind: 'ok', text: '{"tool_use":"run_query"}' } } });
    expect(await failedCases(rig)).toEqual(['scenario model-asks-for-a-tool']);
  });
});

describe('the in-memory adapter wrapped by the audited call', () => {
  it('passes every case through asProvider, and each call also leaves one valid event', async () => {
    const events: AuditEvent[] = [];
    const sink: AuditSink = { record: (event) => (events.push(event), Promise.resolve()) };
    let counter = 0;
    let calls = 0;
    const rig = createScenarioRig({
      wrap: (fixture) => {
        const audited = createAuditedModelCall({ model: fixture, modelRef: 'configured-model', sink, now: () => '2026-01-02T03:04:05Z', newEventId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` });
        const provider = audited.asProvider({ action: 'test.call', actorId: 'actor-1', traceId: 'tr-1' });
        return { complete: (request, signal) => (calls++, provider.complete(request, signal)) };
      },
    });
    expect(await failedCases(rig)).toEqual([]);
    expect(events).toHaveLength(calls);
    expect(calls).toBe(CONFORMANCE_CASES.length);
    for (const event of events) expect(parseAuditEvent(event).ok).toBe(true);
  });
});
