import { parseAnalysisResult } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRequestError } from './errors.ts';
import { DEFAULT_LIMITS } from './limits.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { buildProjection, exactCoverage, node, storedEdge } from './testing/projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const projection = buildProjection({ nodes: [node('a'), node('b'), node('c')], edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c')] });
const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([degreeSample]) });
const request = { algorithm: 'sample_degree', version: '1.0.0', settings: { minDegree: 2 }, projection };

const refusal = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof AnalysisRequestError ? { code: error.code, path: error.path } : error;
  }
};

describe('running a registered algorithm', () => {
  it('returns a result the contract accepts, with the algorithm, the settings echo and the input coverage', async () => {
    const result = await runner.run(request);
    expect(parseAnalysisResult(result).ok).toBe(true);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.algorithm).toEqual({ name: 'sample_degree', version: '1.0.0' });
    expect(result.settings).toEqual({ algorithm: { minDegree: 2 }, limits: DEFAULT_LIMITS });
    expect(result.input).toEqual({ scope: 'input', retrieved: { quality: 'exact', value: 2, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 });
    expect(result.findings.map((finding) => finding.payload)).toEqual([{ node: 'b', degree: 2 }]);
  });

  it('re-scopes a page coverage to the input and keeps a weaker not-retrieved label', async () => {
    const page = buildProjection({ nodes: [node('a')], coverage: { scope: 'page', retrieved: { quality: 'exact', value: 0, scope: 'page' }, notRetrieved: { quality: 'lowerBound', value: 7, scope: 'not-retrieved' }, uncounted: 3 } });
    const result = await runner.run({ ...request, projection: page });
    expect(result.input).toEqual({ scope: 'input', retrieved: { quality: 'exact', value: 0, scope: 'input' }, notRetrieved: { quality: 'lowerBound', value: 7, scope: 'not-retrieved' }, uncounted: 3 });
    const unknown = buildProjection({ nodes: [node('a')], coverage: { ...exactCoverage(0), notRetrieved: { quality: 'unknown', scope: 'not-retrieved' } } });
    expect((await runner.run({ ...request, projection: unknown })).input.notRetrieved).toEqual({ quality: 'unknown', scope: 'not-retrieved' });
  });

  it('gives the same bytes for the same request twice', async () => {
    expect(serializeAnalysisResult(await runner.run(request))).toBe(serializeAnalysisResult(await runner.run(request)));
  });

  it('refuses an unknown algorithm, bad settings and a bad projection before the algorithm is called', async () => {
    const spy = vi.fn(degreeSample.run);
    const guarded = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...degreeSample, run: spy }]) });
    expect(await refusal(guarded.run({ ...request, algorithm: 'missing' }))).toEqual({ code: 'unknown-algorithm', path: 'algorithm' });
    expect(await refusal(guarded.run({ ...request, version: '9.0.0' }))).toEqual({ code: 'unknown-algorithm', path: 'algorithm' });
    expect(await refusal(guarded.run({ ...request, settings: { minDegree: 'two' } }))).toMatchObject({ code: 'invalid-settings' });
    expect(await refusal(guarded.run({ ...request, settings: { extra: 1 } }))).toMatchObject({ code: 'invalid-settings' });
    expect(await refusal(guarded.run({ ...request, settings: [1] }))).toEqual({ code: 'invalid-settings', path: 'settings' });
    expect(await refusal(guarded.run({ ...request, projection: { nodes: [] } }))).toMatchObject({ code: 'invalid-projection' });
    expect(await refusal(guarded.run({ ...request, projection: { ...projection, edges: [storedEdge('e1', 'a', 'missing')] } }))).toEqual({ code: 'invalid-projection', path: 'edges.0' });
    expect(spy).not.toHaveBeenCalled();
  });
});
