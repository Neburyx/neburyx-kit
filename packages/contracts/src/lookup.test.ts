import { describe, expect, it } from 'vitest';
import { parseLookupRequest, parseLookupResult, type LookupProvider, type LookupRequest, type LookupResult } from './lookup.ts';

const subject = { sourceId: 's1', entityType: 'node-a', stableId: 'n1' };
const request = { approvalId: 'a-1', kind: 'registry-check', subject, parameters: {} };
const item = { origin: 'external', provenance: { provider: 'p', retrievedAt: '2026-12-02T10:00:00Z' }, data: {} };

describe('lookup request', () => {
  it('refuses a non-JSON parameter value, a missing field and an extra property', () => {
    expect(parseLookupRequest({ ...request, parameters: { a: () => 1 } }).ok).toBe(false);
    expect(parseLookupRequest({ ...request, parameters: { a: undefined } }).ok).toBe(false);
    expect(parseLookupRequest({ ...request, approvalId: undefined }).ok).toBe(false);
    expect(parseLookupRequest({ ...request, query: 'x' }).ok).toBe(false);
    expect(parseLookupRequest(request).ok).toBe(true);
  });
});

describe('lookup result', () => {
  it('never lets an item pass for graph evidence', () => {
    expect(parseLookupResult({ status: 'found', items: [{ ...item, origin: 'graph' }] }).ok).toBe(false);
    expect(parseLookupResult({ status: 'found', items: [{ provenance: item.provenance, data: {} }] }).ok).toBe(false);
    expect(parseLookupResult({ status: 'found', items: [{ ...item, evidence: { form: 'stored' } }] }).ok).toBe(false);
    expect(parseLookupResult({ status: 'found', items: [item] }).ok).toBe(true);
  });

  it('names the place of an impossible retrieval time', () => {
    const result = parseLookupResult({ status: 'found', items: [{ ...item, provenance: { provider: 'p', retrievedAt: '2026-02-30T10:00:00Z' } }] });
    expect(result).toEqual({ ok: false, issues: [{ path: 'items.0.provenance.retrievedAt', code: 'invalid-instant' }] });
  });
});

describe('the LookupProvider port', () => {
  const fake: LookupProvider = {
    lookup(_request: LookupRequest, signal: AbortSignal): Promise<LookupResult> {
      if (signal.aborted) return Promise.reject(new Error('cancelled'));
      return Promise.resolve({ status: 'not-found' });
    },
  };

  it('returns a result and rejects on cancellation instead of reporting not-found', async () => {
    await expect(fake.lookup(request, new AbortController().signal)).resolves.toEqual({ status: 'not-found' });
    const controller = new AbortController();
    controller.abort();
    await expect(fake.lookup(request, controller.signal)).rejects.toThrow('cancelled');
  });
});
