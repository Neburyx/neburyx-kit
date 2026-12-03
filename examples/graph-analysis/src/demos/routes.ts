import { edgeOf, projectionOf, ref } from '../built.ts';
import type { Demo } from '../outcome.ts';
import { listOf, stableIds } from '../refs.ts';

/** `s` reaches `t` directly, through `a`, and through `b` then `c`. */
const NODES = ['s', 't', 'a', 'b', 'c'];
const EDGES = [edgeOf('q1', 's', 't'), edgeOf('q2', 's', 'a'), edgeOf('q3', 'a', 't'), edgeOf('q4', 's', 'b'), edgeOf('q5', 'b', 'c'), edgeOf('q6', 'c', 't')];

export const routesDemo: Demo = {
  name: 'paths-between',
  run: async (runner) => {
    const request = { algorithm: 'paths_between', version: '1.0.0', settings: { from: ref('s'), to: ref('t') }, projection: projectionOf(NODES, EDGES) };
    const result = await runner.run(request);
    const found = result.findings.map((finding) => ({ nodes: stableIds(listOf(finding.payload, 'nodes')), length: finding.payload['length'], edges: stableIds(finding.evidence) }));
    const want = [
      { nodes: ['s', 't'], length: 1, edges: ['q1'] },
      { nodes: ['s', 'a', 't'], length: 2, edges: ['q2', 'q3'] },
      { nodes: ['s', 'b', 'c', 't'], length: 3, edges: ['q4', 'q5', 'q6'] },
    ];
    return {
      outcomes: [
        {
          title: 'Paths between two chosen nodes',
          request,
          result,
          known: ['s to t: q1 (one edge)', 's, a, t: q2, q3 (two edges)', 's, b, c, t: q4, q5, q6 (three edges)', 'shortest first; the default path length of 4 covers them all'],
          checks: [{ label: 'the three paths are found, shortest first, each citing its edges', ok: JSON.stringify(found) === JSON.stringify(want) }, { label: 'the run is complete', ok: result.completion.status === 'complete' }],
        },
      ],
      notes: [],
    };
  },
};
