import { describe, expect, it } from 'vitest';
import { parseAnalysisResult } from './analysis.ts';

const count = (value: number, scope: string) => ({ quality: 'exact', value, scope });
const evidence = {"form": "stored", "sourceId": "s1", "type": "rel-a", "from": "node-a", "to": "node-b", "stableId": "r1"};
const base = {
  algorithm: { name: 'shortest_path', version: '1.0.0' },
  settings: {},
  input: { scope: 'input', retrieved: count(4, 'input'), notRetrieved: count(0, 'not-retrieved'), uncounted: 0 },
  findings: [{ payload: { path: ['a', 'b'] }, evidence: [evidence], counts: [{ name: 'hops', count: count(1, 'input') }] }],
  skipped: [],
  completion: { status: 'complete' },
};

describe('analysis result', () => {
  it('accepts an exact input count beside an estimated source total', () => {
    const finding = { ...base.findings[0], counts: [{ name: 'in', count: count(4, 'input') }, { name: 'all', count: { quality: 'estimated', value: 90, scope: 'source-total' } }] };
    expect(parseAnalysisResult({ ...base, findings: [finding] }).ok).toBe(true);
  });

  it('refuses a repeated skip code and a skip count of another scope, naming the place', () => {
    const skipped = [{ code: 'masked-value', count: count(1, 'input') }, { code: 'masked-value', count: count(1, 'page') }];
    expect(parseAnalysisResult({ ...base, skipped })).toEqual({
      ok: false,
      issues: [{ path: 'skipped.1.code', code: 'duplicate-skip-code' }, { path: 'skipped.1.count.scope', code: 'skip-scope-mismatch' }],
    });
  });

  it('refuses a refused result that carries findings and a partial one with nothing left undone', () => {
    expect(parseAnalysisResult({ ...base, completion: { status: 'refused', code: 'deadline' } })).toEqual({ ok: false, issues: [{ path: 'findings', code: 'refused-with-findings' }] });
    expect(parseAnalysisResult({ ...base, completion: { status: 'partial', notDone: [] } }).ok).toBe(false);
  });

  it('refuses a repeated count name within one finding', () => {
    const counts = [{ name: 'hops', count: count(1, 'input') }, { name: 'hops', count: count(2, 'input') }];
    const result = parseAnalysisResult({ ...base, findings: [{ ...base.findings[0], counts }] });
    expect(result).toEqual({ ok: false, issues: [{ path: 'findings.0.counts.1.name', code: 'duplicate-count-name' }] });
  });
});
