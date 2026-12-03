import { parseReadResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryReader } from './testing/index.ts';
import { coverageOf, pageOf } from '../test-support/read-fixtures.ts';

// The cast is deliberate: tests feed the reader requests a typed caller could not build (forged tokens, wrong field types).
const request = (extra: Record<string, unknown> = {}) => ({ operation: 'list_items', parameters: {}, ...extra }) as never;
const signal = new AbortController().signal;
const operations = {
  list_items: () => ({ pages: [pageOf(['a']), pageOf(['b'], coverageOf())] }),
  refuses: () => ({ status: 'refused' as const, code: 'not-allowed' }),
  fails: () => ({ status: 'failed' as const, code: 'source-down' }),
};

describe('the in-memory reader', () => {
  it('serves the first page with a continuation, and the next page when the continuation is given', async () => {
    const reader = createMemoryReader(operations);
    const first = await reader.read(request(), signal);
    expect(first).toMatchObject({ status: 'ok', continuation: expect.any(String) });
    const second = await reader.read(request({ continuation: 'continuation' in first ? first.continuation : undefined }), signal);
    expect(second.status).toBe('ok');
    expect(second).not.toHaveProperty('continuation');
    expect(parseReadResult(first).ok && parseReadResult(second).ok).toBe(true);
  });

  it.each([
    ['an operation it does not hold', request({ operation: 'missing_op' }), 'unregistered-operation'],
    ['a continuation it did not issue', request({ continuation: 'somewhere' }), 'invalid-continuation'],
    ['a forged continuation that looks like a page number', request({ continuation: 'page-1' }), 'invalid-continuation'],
    // `as never`: a request with a number for `operation` is the malformed input under test.
    ['a malformed request', { operation: 3 } as never, 'invalid-request'],
    ['an inherited name', request({ operation: 'constructor' }), 'unregistered-operation'],
  ])('refuses %s', async (_name, asked, code) => {
    expect(await createMemoryReader(operations).read(asked, signal)).toEqual({ status: 'refused', code });
  });

  it('refuses a continuation it issued when it is replayed for another operation or other parameters', async () => {
    const reader = createMemoryReader({ ...operations, other_items: operations.list_items });
    const first = await reader.read(request({ parameters: { limit: 1 } }), signal);
    const token = 'continuation' in first ? first.continuation : undefined;
    expect(token).toBeDefined();
    expect(await reader.read(request({ operation: 'other_items', parameters: { limit: 1 }, continuation: token }), signal)).toEqual({ status: 'refused', code: 'invalid-continuation' });
    expect(await reader.read(request({ parameters: { limit: 2 }, continuation: token }), signal)).toEqual({ status: 'refused', code: 'invalid-continuation' });
    expect(await reader.read(request({ parameters: { limit: 1 }, continuation: token }), signal)).toMatchObject({ status: 'ok' });
  });

  it('issues a different continuation to each read', async () => {
    const reader = createMemoryReader(operations);
    const one = await reader.read(request(), signal);
    const two = await reader.read(request(), signal);
    expect('continuation' in one && 'continuation' in two && one.continuation !== two.continuation).toBe(true);
  });

  it('returns a refusal or failure an operation gives, as it is', async () => {
    const reader = createMemoryReader(operations);
    expect(await reader.read(request({ operation: 'refuses' }), signal)).toEqual({ status: 'refused', code: 'not-allowed' });
    expect(await reader.read(request({ operation: 'fails' }), signal)).toEqual({ status: 'failed', code: 'source-down' });
  });

  it('rejects when the signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(createMemoryReader(operations).read(request(), controller.signal)).rejects.toThrow();
  });

  it('lists the requests it served in order', async () => {
    const reader = createMemoryReader(operations);
    const first = await reader.read(request(), signal);
    const token = 'continuation' in first ? first.continuation : undefined;
    await reader.read(request({ continuation: token }), signal);
    expect(reader.log.map((served) => served.continuation)).toEqual([undefined, token]);
  });
});
