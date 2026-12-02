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

describe('a link through an intermediary, outside any edge', () => {
  const via = {"form": "via", "sourceId": "s1", "intermediary": {"sourceId": "s1", "entityType": "node-m", "stableId": "m1"}, "firstLeg": {"form": "stored", "sourceId": "s1", "type": "rel-out", "from": "node-a", "to": "node-m", "stableId": "l1"}, "secondLeg": {"form": "stored", "sourceId": "s1", "type": "rel-in", "from": "node-m", "to": "node-b", "stableId": "l2"}};

  it('refuses the same leg twice, legs that do not meet and a leg from another source, naming the place', () => {
    expect(parseEvidenceRef({ ...via, secondLeg: via.firstLeg })).toEqual({ ok: false, issues: [{ path: 'secondLeg', code: 'repeated-leg' }, { path: '', code: 'leg-mismatch' }] });
    expect(parseEvidenceRef({ ...via, firstLeg: { ...via.firstLeg, sourceId: 's2' } })).toEqual({ ok: false, issues: [{ path: 'firstLeg.sourceId', code: 'leg-source-mismatch' }] });
  });
});
