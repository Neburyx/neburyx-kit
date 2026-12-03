import { edgeOf, projectionOf } from '../built.ts';
import type { Demo } from '../outcome.ts';
import { stableIdOf } from '../refs.ts';

/** `m` receives 100 units of XU from `a` and sends 100 on to `z` sixty seconds later; it also receives 50 units of YU that it never sends on. */
const NODES = ['a', 'b', 'm', 'z'];
const EDGES = [
  edgeOf('r1', 'a', 'm', { observedAt: '2031-05-01T10:00:00Z', amount: { value: '100', unit: 'XU' } }),
  edgeOf('r2', 'm', 'z', { observedAt: '2031-05-01T10:01:00Z', amount: { value: '100', unit: 'XU' } }),
  edgeOf('r3', 'b', 'm', { observedAt: '2031-05-01T10:00:30Z', amount: { value: '50', unit: 'YU' } }),
];

export const movementDemo: Demo = {
  name: 'rapid-movement',
  run: async (runner) => {
    const request = {
      algorithm: 'rapid_movement',
      version: '1.0.0',
      settings: { maxDelaySeconds: 120, windowStart: '2031-05-01T10:00:00Z', windowEnd: '2031-05-01T10:05:00Z' },
      projection: projectionOf(NODES, EDGES),
    };
    const result = await runner.run(request);
    const found = result.findings.map((finding) => ({ node: stableIdOf(finding.payload['node']), unit: finding.payload['unit'], moved: finding.payload['moved'] }));
    return {
      outcomes: [
        {
          title: 'Value that passes through a node soon after it came in',
          request,
          result,
          known: ['one finding: node m, unit XU, moved 100 (it came in at 10:00:00 and went out sixty seconds later, within 120 seconds)', 'no finding for unit YU: m received 50 and sent none of it on', 'units are never converted or added across'],
          checks: [
            { label: 'the one finding is m with 100 units of XU moved', ok: JSON.stringify(found) === JSON.stringify([{ node: 'm', unit: 'XU', moved: { value: '100', unit: 'XU' } }]) },
            { label: 'the evidence is the two edges of unit XU', ok: JSON.stringify(result.findings[0]?.evidence.map(stableIdOf)) === JSON.stringify(['r1', 'r2']) },
            { label: 'the run is complete', ok: result.completion.status === 'complete' },
          ],
        },
      ],
      notes: [],
    };
  },
};
