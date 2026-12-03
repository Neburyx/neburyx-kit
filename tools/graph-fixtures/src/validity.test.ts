import { parseProjection } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { SOURCE_ID } from './index.ts';
import { casesFor, clone, PINNED_SEEDS, projectionValidator, retrievedFromEdges } from './testing/support.ts';

const validate = projectionValidator();
const ROLES = new Set(['actor', 'identifier', 'value-link']);
const NOTHING = { notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
const AT_LEAST = (value: number, uncounted = 0) => ({ notRetrieved: { quality: 'lowerBound', value, scope: 'not-retrieved' }, uncounted });
// what each scenario says lies beyond what was read, written by hand from the scenario
const BEYOND: Record<string, { notRetrieved: unknown; uncounted: number }> = {
  aggregates: NOTHING,
  fields: NOTHING,
  'intermediary-combined': AT_LEAST(4),
  'intermediary-complete': NOTHING,
  'intermediary-leg-masked': AT_LEAST(1),
  'intermediary-leg-missing': AT_LEAST(1),
  'intermediary-leg-unauthorized': AT_LEAST(1),
  'intermediary-page-partial': AT_LEAST(1),
  'masked-values': NOTHING,
  'partial-page': AT_LEAST(5, 2),
  'shared-identifiers': NOTHING,
};

describe.each(PINNED_SEEDS)('every case of seed %i', (seed) => {
  const cases = casesFor(seed);

  it('is accepted by the contract and by the JSON Schema', () => {
    for (const entry of cases) {
      expect(parseProjection(entry.projection), entry.name).toMatchObject({ ok: true });
      expect(validate(entry.projection), entry.name).toBe(true);
    }
  });

  it('is refused by both once an unknown field is added', () => {
    for (const entry of cases) {
      const tampered = { ...clone(entry.projection), extra: 1 };
      expect(parseProjection(tampered).ok, entry.name).toBe(false);
      expect(validate(tampered), entry.name).toBe(false);
    }
  });

  it('carries the one source id in every reference, both legs of a via reference included', () => {
    for (const entry of cases) {
      const text = JSON.stringify(entry.projection);
      const found = [...text.matchAll(/"sourceId":"([^"]*)"/g)].map((match) => match[1]);
      expect(found.length, entry.name).toBeGreaterThan(0);
      expect(new Set(found), entry.name).toEqual(new Set([SOURCE_ID]));
    }
  });

  it('states a retrieved count equal to the coverage rule read from its edges, and a not-retrieved count and uncounted number equal to the hand-written scenario table, as its expected answer does too', () => {
    for (const entry of cases) {
      const { coverage } = entry.projection;
      expect(coverage.retrieved, entry.name).toEqual(retrievedFromEdges(entry.projection, coverage.scope));
      expect({ notRetrieved: coverage.notRetrieved, uncounted: coverage.uncounted }, entry.name).toEqual(BEYOND[entry.name]);
      expect({ notRetrieved: entry.expected.coverage.notRetrieved, uncounted: entry.expected.coverage.uncounted }, entry.name).toEqual(BEYOND[entry.name]);
      expect(entry.expected.coverage.scope, entry.name).toBe(coverage.scope);
    }
  });

  it('gives every node and edge one of the three roles, except the one stated unmapped node', () => {
    for (const entry of cases) {
      const unmapped = entry.projection.nodes.filter((node) => node.role === undefined).map((node) => node.ref.stableId);
      expect(unmapped, entry.name).toEqual(entry.expected.unmappedNodes ?? []);
      for (const node of entry.projection.nodes) if (node.role !== undefined) expect(ROLES.has(node.role), entry.name).toBe(true);
      for (const edge of entry.projection.edges) expect(ROLES.has(edge.role ?? ''), entry.name).toBe(true);
    }
  });
});
