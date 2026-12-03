import { describe, expect, it } from 'vitest';
import { readCredential } from './credential.ts';
import { EXPIRED, startDeadline } from './deadline.ts';
import { ProviderSettingError, parseServiceUrl, serviceBase } from './errors.ts';
import { codeOfStatus, errorTypeOf, reportFailure, usageFromCounts } from './reply.ts';

describe('the usage a reply states', () => {
  it.each([
    ['a missing count', { input: 5, output: undefined }],
    ['a negative count', { input: -1, output: 4 }],
    ['a fractional count', { input: 1.5, output: 4 }],
    ['a count that is text', { input: '5', output: 4 }],
    ['a count that is not a number', { input: Number.NaN, output: 4 }],
  ])('is unknown, never zeros, for %s', (_name, counts) => {
    expect(usageFromCounts(counts)).toEqual({ state: 'unknown' });
  });

  it('keeps a stated zero as zero and leaves out a cache count that is not valid', () => {
    expect(usageFromCounts({ input: 0, output: 0, cacheRead: 0, cacheWrite: -3 })).toEqual({ state: 'known', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
    expect(usageFromCounts({ input: 7, output: 9 })).toEqual({ state: 'known', inputTokens: 7, outputTokens: 9 });
  });
});

describe('the failure a report holds', () => {
  it('takes an error type of at most 64 letters and underscores', () => {
    expect(errorTypeOf({ error: { type: 'rate_limit_error' } })).toBe('rate_limit_error');
    expect(errorTypeOf({ error: { type: 'a'.repeat(64) } })).toBe('a'.repeat(64));
  });

  it.each([['too long', { error: { type: 'a'.repeat(65) } }], ['spaced', { error: { type: 'a long PRIVATE type' } }], ['missing', { error: {} }], ['not an object', 'text'], ['absent', undefined]])('calls an error type that is %s unrecognized', (_name, body) => {
    expect(errorTypeOf(body)).toBe('unrecognized');
  });

  it.each([
    [401, 'rejected'],
    [403, 'rejected'],
    [429, 'rate-limited'],
    [400, 'provider-error'],
    [503, 'provider-error'],
  ])('maps the status %i to %s', (status, code) => {
    expect(codeOfStatus(status)).toBe(code);
  });

  it('leaves the answer alone when the report throws', () => {
    expect(() => reportFailure(() => { throw new Error('boom'); }, { code: 'timeout' })).not.toThrow();
  });
});

describe('the base of a service URL', () => {
  it.each([
    ['https://service.test', 'https://service.test'],
    ['https://service.test/', 'https://service.test'],
    ['https://service.test/llm', 'https://service.test/llm'],
    ['https://service.test/llm/', 'https://service.test/llm'],
    ['https://service.test:8443/a/b//', 'https://service.test:8443/a/b'],
  ])('keeps the origin and the path prefix of %s and drops the trailing slashes', (value, expected) => {
    expect(serviceBase(parseServiceUrl(value, 'the service URL'))).toBe(expected);
  });
});

describe('the service URL', () => {
  it('accepts http and https and refuses user information, another scheme and text that is not a URL, naming the setting and never the value', () => {
    expect(parseServiceUrl('https://service.test', 'the service URL').hostname).toBe('service.test');
    for (const [value, reason] of [['https://user:secret@service.test', 'user information'], ['ftp://service.test', 'http or https'], ['::garbage::', 'is not a URL'], ['https://service.test/gateway?x=1', 'no query or fragment'], ['https://service.test?x=1', 'no query or fragment'], ['https://service.test/#x', 'no query or fragment'], ['https://service.test/gateway?', 'no query or fragment']] as const) {
      let failure: unknown;
      try {
        parseServiceUrl(value, 'the service URL');
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(ProviderSettingError);
      expect((failure as Error).message).toContain('the service URL');
      expect((failure as Error).message).toContain(reason);
      expect((failure as Error).message).not.toContain('secret');
    }
  });
});

describe('the credential', () => {
  it('is read now, trimmed, and unusable when absent, blank or thrown', async () => {
    expect(await readCredential(() => '  generated-credential  ')).toBe('generated-credential');
    expect(await readCredential(() => Promise.resolve('later'))).toBe('later');
    expect(await readCredential(() => undefined)).toBeUndefined();
    expect(await readCredential(() => '   ')).toBeUndefined();
    expect(await readCredential(() => { throw new Error('PRIVATE-PATH'); })).toBeUndefined();
  });
});

describe('the one deadline', () => {
  it('ends at once for a signal that is already aborted, and when the caller aborts later', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const early = startDeadline(10_000, aborted.signal);
    expect(early.signal.aborted).toBe(true);
    early.stop();
    const caller = new AbortController();
    const later = startDeadline(10_000, caller.signal);
    caller.abort();
    expect(await later.expired).toBe(EXPIRED);
    later.stop();
  });

  it('ends when the time passes', async () => {
    const run = startDeadline(20, new AbortController().signal);
    expect(await run.expired).toBe(EXPIRED);
    run.stop();
  });
});
