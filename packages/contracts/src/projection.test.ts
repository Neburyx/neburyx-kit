import { describe, expect, it } from 'vitest';
import { parseProjection } from './projection.ts';

const coverage = { scope: 'input', retrieved: { quality: 'exact', value: 0, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
const intermediary = { sourceId: 's', entityType: 'm', stableId: 'm1' };

describe('parseProjection', () => {
  it('accepts a projection that lists an intermediary it could not link', () => {
    expect(parseProjection({ coverage, nodes: [], edges: [], incompleteLinks: [{ intermediary, reasons: ['leg-missing'] }] }).ok).toBe(true);
  });

  it('refuses an intermediary that is also a node, naming the rule and the place', () => {
    const result = parseProjection({ coverage, nodes: [{ ref: intermediary, values: [] }], edges: [], incompleteLinks: [{ intermediary, reasons: ['leg-missing'] }] });
    expect(result).toEqual({ ok: false, issues: [{ path: 'incompleteLinks.0.intermediary', code: 'intermediary-as-node' }] });
  });

  it('refuses a structurally wrong projection before the semantic rules', () => {
    expect(parseProjection({ coverage, nodes: [], edges: [] }).ok).toBe(false);
  });
});
