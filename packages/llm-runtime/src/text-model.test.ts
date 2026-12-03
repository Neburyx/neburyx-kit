import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ModelCallRecord, ModelFailure } from '@neburyx-kit/contracts';
import { FAILURE_CODES, promptRecordOf, type FailureCode, type ModelAnswer, type ModelRequest, type TextModel, type TokenUsage } from './index.ts';

const PROMPT: ModelAnswer['prompt'] = { id: 'test.prompt', version: 1, sha256: 'a'.repeat(64) };

describe('the request of the text model', () => {
  it('holds a prompt id, a version, optional fixed instructions and the values, and nothing else', () => {
    const request: ModelRequest = { promptId: 'test.prompt', version: 1, instructions: 'Answer in one word.', values: 'who is ‹item#1›?' };
    expect(Object.keys(request).sort()).toEqual(['instructions', 'promptId', 'values', 'version']);
  });

  it('refuses at compile time every field that could carry a tool or a sampling setting', () => {
    // @ts-expect-error tools
    const tools: ModelRequest = { promptId: 'test.prompt', version: 1, values: '', tools: [] };
    // @ts-expect-error messages
    const messages: ModelRequest = { promptId: 'test.prompt', version: 1, values: '', messages: [] };
    // @ts-expect-error a system text under another name
    const system: ModelRequest = { promptId: 'test.prompt', version: 1, values: '', system: 'x' };
    // @ts-expect-error a sampling setting
    const temperature: ModelRequest = { promptId: 'test.prompt', version: 1, values: '', temperature: 0 };
    // @ts-expect-error the values are text
    const objectValues: ModelRequest = { promptId: 'test.prompt', version: 1, values: { x: 1 } };
    // @ts-expect-error the version is required
    const noVersion: ModelRequest = { promptId: 'test.prompt', values: '' };
    expect([tools, messages, system, temperature, objectValues, noVersion]).toHaveLength(6);
  });

  it('records the id, the version and the SHA-256 of the fixed instructions, never of the values', () => {
    const request: ModelRequest = { promptId: 'test.prompt', version: 2, instructions: 'Answer in one word.', values: 'first' };
    const record = promptRecordOf(request);
    expect(record).toMatchObject({ id: 'test.prompt', version: 2 });
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(promptRecordOf({ ...request, values: 'second' })).toEqual(record);
    expect(promptRecordOf({ ...request, instructions: 'Answer in two words.' }).sha256).not.toBe(record.sha256);
  });

  it('hashes no instructions as the SHA-256 of nothing', () => {
    expect(promptRecordOf({ promptId: 'test.prompt', version: 1, values: 'x' }).sha256).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('the answer of the text model', () => {
  function describeAnswer(answer: ModelAnswer): string {
    switch (answer.status) {
      case 'ok':
        return `ok ${answer.text}`;
      case 'refused':
        return 'refused';
      case 'failed':
        return `failed ${answer.code}`;
      default: {
        const unreachable: never = answer;
        return unreachable;
      }
    }
  }

  function missingACase(answer: ModelAnswer): string {
    switch (answer.status) {
      case 'ok':
        return 'ok';
      case 'refused':
        return 'refused';
      default: {
        // @ts-expect-error the failed case is not handled
        const unreachable: never = answer;
        return unreachable;
      }
    }
  }

  it('is handled by an exhaustive switch', () => {
    expect(describeAnswer({ status: 'ok', text: 'draft', usage: { state: 'known', inputTokens: 1, outputTokens: 2 }, model: 'model-a', prompt: PROMPT })).toBe('ok draft');
    expect(describeAnswer({ status: 'refused', usage: { state: 'unknown' }, prompt: PROMPT })).toBe('refused');
    for (const code of FAILURE_CODES) expect(describeAnswer({ status: 'failed', code, prompt: PROMPT })).toBe(`failed ${code}`);
    expect(missingACase({ status: 'refused', usage: { state: 'unknown' }, prompt: PROMPT })).toBe('refused');
  });

  it('names every failure of a call with one code, each a failure the contract knows', () => {
    const codes: readonly FailureCode[] = FAILURE_CODES;
    expect(codes).toEqual(['timeout', 'unreachable', 'rejected', 'rate-limited', 'provider-error', 'bad-reply', 'truncated']);
    expectTypeOf<FailureCode>().toExtend<ModelFailure>();
    expectTypeOf<Exclude<ModelFailure, FailureCode>>().toEqualTypeOf<'prompt-mismatch'>();
  });

  it('carries the prompt record on every variant', () => {
    // @ts-expect-error the prompt record is required on a failed answer
    const failed: ModelAnswer = { status: 'failed', code: 'timeout' };
    // @ts-expect-error the prompt record is required on a refused answer
    const refused: ModelAnswer = { status: 'refused', usage: { state: 'unknown' } };
    expect([failed, refused]).toHaveLength(2);
  });

  it('holds no text on an answer that is not ok', () => {
    expectTypeOf<Extract<ModelAnswer, { status: 'refused' | 'failed' }>>().not.toHaveProperty('text');
    // @ts-expect-error a refused answer has no text
    const refused: ModelAnswer = { status: 'refused', usage: { state: 'unknown' }, prompt: PROMPT, text: 'x' };
    expect(refused).toBeDefined();
  });

  it('may keep the received text on a refused or failed answer only', () => {
    const refused: ModelAnswer = { status: 'refused', usage: { state: 'unknown' }, prompt: PROMPT, received: 'draft' };
    const failed: ModelAnswer = { status: 'failed', code: 'bad-reply', prompt: PROMPT, received: 'draft' };
    // @ts-expect-error an ok answer has its text and no received text
    const ok: ModelAnswer = { status: 'ok', text: 't', usage: { state: 'unknown' }, model: 'model-a', prompt: PROMPT, received: 'draft' };
    expect([refused, failed, ok]).toHaveLength(3);
  });
});

describe('the usage of an answer', () => {
  it('is the usage of the contract', () => {
    expectTypeOf<TokenUsage>().toEqualTypeOf<ModelCallRecord['usage']>();
  });

  it('shows an unknown count as unknown and never as a number', () => {
    const unknown: TokenUsage = { state: 'unknown' };
    // @ts-expect-error a number cannot stand for a count that is not known
    const number: TokenUsage = 0;
    // @ts-expect-error an unknown count has no token fields
    const withTokens: TokenUsage = { state: 'unknown', inputTokens: 0, outputTokens: 0 };
    expect([unknown, number, withTokens]).toHaveLength(3);
  });

  it('leaves a cache count out when the provider did not state it', () => {
    const known: TokenUsage = { state: 'known', inputTokens: 3, outputTokens: 4 };
    expect('cacheReadTokens' in known).toBe(false);
  });

  it('may be absent, known or unknown on a failed answer, and refuses anything else', () => {
    const absent: ModelAnswer = { status: 'failed', code: 'truncated', prompt: PROMPT };
    const known: ModelAnswer = { status: 'failed', code: 'truncated', usage: { state: 'known', inputTokens: 12, outputTokens: 256 }, prompt: PROMPT };
    const unknown: ModelAnswer = { status: 'failed', code: 'timeout', usage: { state: 'unknown' }, prompt: PROMPT };
    // @ts-expect-error a bare number is not a usage
    const number: ModelAnswer = { status: 'failed', code: 'truncated', usage: 0, prompt: PROMPT };
    expect([absent, known, unknown, number]).toHaveLength(4);
  });
});

describe('the text model', () => {
  it('is called with a request and an abort signal, and nothing else', async () => {
    const model: TextModel = { complete: async () => ({ status: 'refused', usage: { state: 'unknown' }, prompt: PROMPT }) };
    expect((await model.complete({ promptId: 'test.prompt', version: 1, values: '' }, new AbortController().signal)).status).toBe('refused');
    // @ts-expect-error a third required argument is not part of the interface
    const extra: TextModel = { complete: async (_request: ModelRequest, _signal: AbortSignal, _more: string) => ({ status: 'refused', usage: { state: 'unknown' }, prompt: PROMPT }) };
    // @ts-expect-error the signal is not optional for a caller
    void model.complete({ promptId: 'test.prompt', version: 1, values: '' });
    expect(extra).toBeDefined();
  });
});
