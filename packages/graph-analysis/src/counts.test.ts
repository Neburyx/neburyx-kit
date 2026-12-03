import type { CountLabel } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { exactCount, sumCounts } from './counts.ts';
import { AnalysisFaultError } from './errors.ts';

const bound = (value: number): CountLabel => ({ quality: 'lowerBound', value, scope: 'members' });
const estimate = (value: number, observedAt?: string): CountLabel => (observedAt === undefined ? { quality: 'estimated', value, scope: 'members' } : { quality: 'estimated', value, scope: 'members', observedAt });
const unknown: CountLabel = { quality: 'unknown', scope: 'members' };
const exact = (value: number) => exactCount(value, 'members');

describe('adding counts', () => {
  it('never improves a quality', () => {
    expect(sumCounts('members', [exact(2), exact(3)])).toEqual({ quality: 'exact', value: 5, scope: 'members' });
    expect(sumCounts('members', [bound(2), exact(3)])).toEqual({ quality: 'lowerBound', value: 5, scope: 'members' });
    expect(sumCounts('members', [bound(2), bound(3)])).toEqual({ quality: 'lowerBound', value: 5, scope: 'members' });
    expect(sumCounts('members', [estimate(2, '2026-01-01T00:00:00Z'), exact(3), estimate(4, '2026-02-01T00:00:00Z')])).toEqual({ quality: 'estimated', value: 9, scope: 'members', observedAt: '2026-02-01T00:00:00Z' });
    expect(sumCounts('members', [estimate(2), estimate(4)])).toEqual({ quality: 'estimated', value: 6, scope: 'members' });
    expect(sumCounts('members', [bound(2), estimate(4)])).toEqual({ quality: 'unknown', scope: 'members' });
    expect(sumCounts('members', [exact(1), unknown])).toEqual({ quality: 'unknown', scope: 'members' });
  });

  it('gives an exact zero for no parts and unknown for a sum past the largest whole count', () => {
    expect(sumCounts('input', [])).toEqual({ quality: 'exact', value: 0, scope: 'input' });
    expect(sumCounts('members', [exact(Number.MAX_SAFE_INTEGER), exact(1)])).toEqual({ quality: 'unknown', scope: 'members' });
  });

  it('refuses parts of another scope', () => {
    const attempt = (): CountLabel => sumCounts('members', [exact(1), exactCount(1, 'input')]);
    expect(attempt).toThrow(AnalysisFaultError);
    expect(attempt).toThrow(/mixed-count-scope/);
  });
});
