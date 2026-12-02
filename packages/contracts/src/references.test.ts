import { describe, expect, it } from 'vitest';
import { parseCoverage } from './coverage.ts';
import { parseElementRef, parseEvidenceRef } from './references.ts';

const element = { sourceId: 's1', entityType: 'node-a', stableId: 'n1' };
const stored = { form: 'stored', sourceId: 's1', type: 'rel-a', from: 'node-a', to: 'node-b', stableId: 'r1' };

describe('references', () => {
  it('parses an element reference and refuses an empty field', () => {
    expect(parseElementRef(element).ok).toBe(true);
    expect(parseElementRef({ ...element, stableId: '' }).ok).toBe(false);
  });

  it('refuses an evidence reference that names no form', () => {
    const { form: _form, ...withoutForm } = stored;
    expect(parseEvidenceRef(withoutForm).ok).toBe(false);
  });

  it('keeps the form of each reference', () => {
    const result = parseEvidenceRef(stored);
    expect(result.ok && result.value.form).toBe('stored');
  });
});

describe('coverage', () => {
  const retrieved = { quality: 'estimated', value: 11, scope: 'input' };
  const notRetrieved = { quality: 'unknown', scope: 'not-retrieved' };

  it('accepts a retrieved count with the coverage scope and an unknown remainder', () => {
    expect(parseCoverage({ scope: 'input', retrieved, notRetrieved, uncounted: 5 }).ok).toBe(true);
  });

  it('refuses a retrieved count whose scope differs from the coverage scope', () => {
    const result = parseCoverage({ scope: 'page', retrieved, notRetrieved, uncounted: 0 });
    expect(result).toEqual({ ok: false, issues: [{ path: 'retrieved.scope', code: 'retrieved-scope-mismatch' }] });
  });

  it('refuses a remainder that is not scoped not-retrieved', () => {
    const result = parseCoverage({ scope: 'input', retrieved, notRetrieved: { quality: 'exact', value: 0, scope: 'input' }, uncounted: 0 });
    expect(result.ok).toBe(false);
  });
});
