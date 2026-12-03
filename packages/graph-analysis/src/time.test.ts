import { describe, expect, it } from 'vitest';
import { createSkipLedger } from './ledger.ts';
import { prepareInput } from './prepare.ts';
import { buildProjection, elementRef, node, storedEdge } from './testing/projections.ts';

const aggregate = (extra: { observedFirst?: string; observedLast?: string }) => ({
  ref: { form: 'aggregate' as const, sourceId: 'analysis-source', type: 'link-kind', from: elementRef('a'), to: elementRef('b') },
  from: elementRef('a'),
  to: elementRef('b'),
  direction: 'directed' as const,
  memberCount: { quality: 'exact' as const, value: 3, scope: 'members' },
  memberData: 'none' as const,
  ...extra,
});

describe('reading the time of an edge', () => {
  const projection = buildProjection({
    nodes: [node('a'), node('b')],
    edges: [storedEdge('timed', 'a', 'b', { observedAt: '2026-01-02T03:04:05Z' }), storedEdge('untimed', 'a', 'b'), aggregate({ observedFirst: '2026-01-01T00:00:00Z', observedLast: '2026-01-09T00:00:00Z' }), aggregate({ observedFirst: '2026-01-01T00:00:00Z' })],
  });

  it('gives the instant of a single edge and the first and last of an aggregate; counts missing time once per edge', () => {
    const ledger = createSkipLedger();
    const edges = prepareInput(projection).edges;
    const times = edges.map((edge) => ledger.read.time(edge));
    edges.forEach((edge) => ledger.read.time(edge));
    expect(times.filter((time) => time !== undefined)).toEqual(expect.arrayContaining([{ first: '2026-01-02T03:04:05Z', last: '2026-01-02T03:04:05Z' }, { first: '2026-01-01T00:00:00Z', last: '2026-01-09T00:00:00Z' }]));
    expect(times.filter((time) => time === undefined)).toHaveLength(2);
    expect(ledger.entries()).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }]);
  });
});
