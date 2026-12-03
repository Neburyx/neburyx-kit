import { parseAnalysisResult } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, node, storedEdge } from './testing/projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const reader = {
  ...degreeSample,
  run: async (...[input, , context]: Parameters<typeof degreeSample.run>) => {
    for (const each of input.nodes) context.read.value(each, 'k');
    for (const edge of input.edges) context.read.time(edge);
    return { findings: [] };
  },
};

describe('the skipped list of a result', () => {
  it('holds one exact input-scope entry per code that was hit, in contract order, and none for a code that was not', async () => {
    const projection = buildProjection({
      nodes: [node('a', [{ key: 'k', state: 'masked' }]), node('b', [{ key: 'k', state: 'masked' }]), node('c', [{ key: 'k', state: 'unavailable' }]), node('d', [{ key: 'k', state: 'present', dataClass: 'text', text: 'x' }])],
      edges: [storedEdge('e1', 'a', 'b')],
    });
    const result = await createAnalysisRunner({ registry: createAlgorithmRegistry([reader]) }).run({ algorithm: 'sample_degree', version: '1.0.0', projection });
    expect(result.skipped).toEqual([
      { code: 'masked-value', count: { quality: 'exact', value: 2, scope: 'input' } },
      { code: 'unavailable-value', count: { quality: 'exact', value: 1, scope: 'input' } },
      { code: 'missing-time', count: { quality: 'exact', value: 1, scope: 'input' } },
    ]);
    expect(parseAnalysisResult(result).ok).toBe(true);
  });

  it('is empty when nothing was skipped', async () => {
    const result = await createAnalysisRunner({ registry: createAlgorithmRegistry([reader]) }).run({ algorithm: 'sample_degree', version: '1.0.0', projection: buildProjection({ nodes: [node('a')] }) });
    expect(result.skipped).toEqual([]);
  });
});
