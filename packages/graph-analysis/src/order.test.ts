import { describe, expect, it, vi } from 'vitest';
import { canonicalJson } from './canonical.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const nodes = ['a', 'b', 'c', 'd'].map((id) => node(id));
const edges = [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'd'), storedEdge('e4', 'b', 'd')];
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([degreeSample]) });
const run = (projection: ReturnType<typeof buildProjection>) => runner.run({ algorithm: 'sample_degree', version: '1.0.0', settings: { minDegree: 1 }, projection });

describe('the order of the input', () => {
  it('does not change the result: nodes and edges listed in another order give the same bytes', async () => {
    const first = serializeAnalysisResult(await run(buildProjection({ nodes, edges })));
    const second = serializeAnalysisResult(await run(buildProjection({ nodes: [...nodes].reverse(), edges: [...edges].reverse() })));
    expect(second).toBe(first);
  });

  it('writes object keys in sorted order at every depth', () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: [{ z: 1, y: 2 }] } })).toBe('{"a":{"c":[{"y":2,"z":1}],"d":1},"b":1}');
  });
});
