import { edgeOf, projectionOf } from '../built.ts';
import type { Demo, Outcome } from '../outcome.ts';
import { listOf, stableIds } from '../refs.ts';

/** A directed three-cycle through n1, n2, n3; a directed two-cycle through n1 and n4; and a self-edge on n3. */
export const CYCLE_NODES = ['n1', 'n2', 'n3', 'n4'];
export const CYCLE_EDGES = [
  edgeOf('c1', 'n1', 'n2', { observedAt: '2031-01-01T00:00:00Z' }),
  edgeOf('c2', 'n2', 'n3', { observedAt: '2031-01-01T01:00:00Z' }),
  edgeOf('c3', 'n3', 'n1', { observedAt: '2031-01-01T02:00:00Z' }),
  edgeOf('c4', 'n1', 'n4', { observedAt: '2031-01-02T00:00:00Z' }),
  edgeOf('c5', 'n4', 'n1', { observedAt: '2031-01-02T00:00:00Z' }),
  edgeOf('c6', 'n3', 'n3', { observedAt: '2031-01-03T00:00:00Z' }),
];

const walks = (result: Outcome['result']) => result.findings.map((finding) => ({ length: finding.payload['length'], nodes: stableIds(listOf(finding.payload, 'nodes')), edges: stableIds(listOf(finding.payload, 'edges')) }));
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

export const cyclesDemo: Demo = {
  name: 'cycles',
  run: async (runner) => {
    const projection = projectionOf(CYCLE_NODES, CYCLE_EDGES);
    const plain = { algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 3 }, projection };
    const plainResult = await runner.run(plain);
    const wantPlain = [
      { length: 3, nodes: ['n1', 'n2', 'n3'], edges: ['c1', 'c2', 'c3'] },
      { length: 2, nodes: ['n1', 'n4'], edges: ['c4', 'c5'] },
      { length: 1, nodes: ['n3'], edges: ['c6'] },
    ];
    const timed = { ...plain, settings: { maxLength: 3, increasingTime: true } };
    const timedResult = await runner.run(timed);
    const wantTimed = [wantPlain[0], wantPlain[2]];
    return {
      outcomes: [
        {
          title: 'Cycles up to three edges',
          request: plain,
          result: plainResult,
          known: ['c1, c2, c3: the three-cycle through n1, n2, n3', 'c4, c5: the two-cycle through n1 and n4', 'c6: the self-edge on n3, a cycle of one edge', 'listed from the smallest node, then by edge keys'],
          checks: [{ label: 'the cycles are the three stated, in the stated order', ok: same(walks(plainResult), wantPlain) }, { label: 'the run is complete', ok: plainResult.completion.status === 'complete' }],
        },
        {
          title: 'Cycles whose edge times increase',
          request: timed,
          result: timedResult,
          known: ['c1, c2, c3: times rise by an hour each, so it counts', 'c6: a self-edge with one time counts', 'c4, c5: both were seen at one instant, so no rotation is strictly increasing and the two-cycle does not count'],
          checks: [{ label: 'the cycles are the three-cycle and the self-edge, in that order', ok: same(walks(timedResult), wantTimed) }, { label: 'the two-cycle is absent', ok: walks(timedResult).every((walk) => !walk.edges.includes('c4')) }],
        },
      ],
      notes: [],
    };
  },
};
