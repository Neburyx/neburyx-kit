import { describe, expect, it } from 'vitest';
import { parseRankedValues, parseSentenceCitations } from './citation.ts';

const element = { sourceId: 's', entityType: 't', stableId: 'n1' };
const coverage = { scope: 'page', retrieved: { quality: 'exact', value: 1, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };

describe('sentence citations', () => {
  it('lets a sentence that cites only an element stand without a read', () => {
    expect(parseSentenceCitations({ citations: [{ kind: 'element', ref: element }], reads: [] }).ok).toBe(true);
  });

  it('refuses an element a cited read did not list, naming the place', () => {
    const reads = [{ kind: 'read', key: 'c1', listed: [], coverage }];
    const result = parseSentenceCitations({ citations: [{ kind: 'read', key: 'c1' }, { kind: 'element', ref: element }], reads });
    expect(result).toEqual({ ok: false, issues: [{ path: 'citations.1.ref', code: 'unlisted-element' }] });
  });

  it('does not let a coverage line stand for a read', () => {
    const result = parseSentenceCitations({ citations: [{ kind: 'read', key: 'c2' }], reads: [{ kind: 'coverage', key: 'c2', coverage }] });
    expect(result.ok).toBe(false);
  });
});

describe('ranked values', () => {
  it('refuses a repeated key and a class that has no order', () => {
    const number = { state: 'present', dataClass: 'number', text: '3' };
    expect(parseRankedValues({ ref: element, values: [{ key: 'a', ...number }, { key: 'a', ...number }] }).ok).toBe(false);
    expect(parseRankedValues({ ref: element, values: [{ key: 'a', state: 'present', dataClass: 'boolean', text: 'true' }] }).ok).toBe(false);
  });
});
