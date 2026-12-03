import type { Projection } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_NODE_TYPE, TEST_SOURCE } from './testing/projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const leg = (stableId: string, type: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });
const transfer = {
  ref: { form: 'via' as const, sourceId: TEST_SOURCE, intermediary: elementRef('t1'), firstLeg: leg('l1', 'leg-one'), secondLeg: leg('l2', 'leg-two') },
  from: elementRef('a'),
  to: elementRef('b'),
  direction: 'directed' as const,
};
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([degreeSample]) });
const run = (projection: Projection) => runner.run({ algorithm: 'sample_degree', version: '1.0.0', projection });
const nodes = [node('a'), node('b'), node('c')];

describe('incomplete links', () => {
  it('counts every incomplete link, whatever its reasons, as skipped, exact within the input', async () => {
    const projection = buildProjection({
      nodes,
      edges: [storedEdge('e1', 'a', 'b')],
      incompleteLinks: [
        { intermediary: elementRef('t1'), reasons: ['leg-missing'] },
        { intermediary: elementRef('t2'), reasons: ['leg-masked'] },
        { intermediary: elementRef('t3'), reasons: ['leg-unauthorized', 'page-partial'] },
      ],
    });
    const result = await run(projection);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 3, scope: 'input' } }]);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it('gives a link built through two legs as one edge carrying its reference with both legs', async () => {
    const result = await run(buildProjection({ nodes, edges: [transfer] }));
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]?.evidence).toEqual([transfer.ref]);
    expect(result.findings[0]?.evidence[0]).toMatchObject({ form: 'via', firstLeg: { stableId: 'l1' }, secondLeg: { stableId: 'l2' } });
  });
});
