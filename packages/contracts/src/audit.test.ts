import { describe, expect, it } from 'vitest';
import { parseAuditEvent, parseModelCallRecord, type AuditEvent, type AuditSink } from './audit.ts';

const record = { model: 'model-a', prompt: { id: 'p.v1', version: 1, sha256: 'a'.repeat(64) }, usage: { state: 'known', inputTokens: 1, outputTokens: 1 }, outcome: 'ok' };
const event = {
  eventId: '123e4567-e89b-12d3-a456-426614174000',
  at: '2026-12-02T10:00:00Z',
  action: 'tool.call',
  actorId: 'user:1',
  traceId: 't-1',
  result: 'success',
  detail: { kind: 'tool-call', name: 'count_items', version: '1.0.0', outcome: 'ok' },
};

describe('model call record', () => {
  it('needs a failure when and only when the call failed, and has nowhere to put a prompt or a reply', () => {
    expect(parseModelCallRecord({ ...record, outcome: 'failed' }).ok).toBe(false);
    expect(parseModelCallRecord({ ...record, failure: 'timeout' }).ok).toBe(false);
    expect(parseModelCallRecord({ ...record, outcome: 'failed', failure: 'timeout' }).ok).toBe(true);
    expect(parseModelCallRecord({ ...record, reply: 'text' }).ok).toBe(false);
  });
});

describe('audit event', () => {
  it('refuses a result that does not follow the outcome, naming the place', () => {
    expect(parseAuditEvent({ ...event, result: 'failed' })).toEqual({ ok: false, issues: [{ path: 'result', code: 'result-outcome-mismatch' }] });
    expect(parseAuditEvent({ ...event, detail: { kind: 'model-call', record: { ...record, outcome: 'cancelled' } }, result: 'failed' }).ok).toBe(true);
  });

  it('accepts an identifier with non-standard variant bits and refuses a free field', () => {
    expect(parseAuditEvent({ ...event, eventId: '123e4567-e89b-12d3-f456-426614174000' }).ok).toBe(true);
    expect(parseAuditEvent({ ...event, message: 'a sentence' }).ok).toBe(false);
  });
});

describe('the AuditSink port', () => {
  it('lets the caller see a failure when the sink rejects', async () => {
    const sink: AuditSink = { record: () => Promise.reject(new Error('full')) };
    const call = async (): Promise<void> => sink.record(event as AuditEvent, new AbortController().signal);
    await expect(call()).rejects.toThrow('full');
  });

  it('resolves once an in-memory fake has accepted the event', async () => {
    const kept: AuditEvent[] = [];
    const sink: AuditSink = { record: (value) => { kept.push(value); return Promise.resolve(); } };
    await sink.record(event as AuditEvent, new AbortController().signal);
    expect(kept).toHaveLength(1);
  });
});
