import type { Projection } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRegistrationError, AnalysisRequestError } from './errors.ts';
import { DEFAULT_LIMITS, LIMIT_CEILINGS } from './limits.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, type AnalysisRunnerOptions } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge } from './testing/projections.ts';
import { createLoopSample, memberDegreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const nodes = ['a', 'b', 'c'].map((id) => node(id));
const projection = buildProjection({ nodes, edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c')] });
const make = (sample = createLoopSample(), extra: Partial<AnalysisRunnerOptions> = {}) => createAnalysisRunner({ registry: createAlgorithmRegistry([sample, memberDegreeSample]), ...extra });
const loop = (settings: object, extra: object = {}, target: Projection = projection) => ({ algorithm: 'sample_loop', version: '1.0.0', settings, projection: target, ...extra });
const failure = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => undefined, (error: unknown) => (error instanceof AnalysisRequestError || error instanceof AnalysisRegistrationError ? { code: error.code, path: error.path } : error));

describe('the limits of a runner', () => {
  it('refuses a ceiling of zero or below, or a default above its ceiling, when it is created', () => {
    const attempt = (limits: AnalysisRunnerOptions['limits']) => (): unknown => make(createLoopSample(), { limits });
    expect(attempt({ ceilings: { maxSteps: 0 } })).toThrow(/invalid-limits at ceilings.maxSteps/);
    expect(attempt({ ceilings: { deadlineMs: -5 } })).toThrow(/invalid-limits at ceilings.deadlineMs/);
    expect(attempt({ defaults: { maxEdges: LIMIT_CEILINGS.maxEdges + 1 } })).toThrow(/invalid-limits at defaults.maxEdges/);
    expect(attempt({ defaults: { maxElements: 1.5 } })).toThrow(/invalid-limits at defaults.maxElements/);
  });

  it('takes the defaults for a limit a request does not set and echoes the effective limits', async () => {
    const result = await make().run(loop({ batches: 1 }, { limits: { maxSteps: 7 } }));
    expect(result.settings).toEqual({ algorithm: { batches: 1 }, limits: { ...DEFAULT_LIMITS, maxSteps: 7 } });
  });

  it('refuses a limit above its ceiling, or not a whole number, before anything runs', async () => {
    const spy = vi.fn();
    const runner = make({ ...createLoopSample(), run: spy });
    expect(await failure(runner.run(loop({}, { limits: { maxSteps: LIMIT_CEILINGS.maxSteps + 1 } })))).toEqual({ code: 'limit-above-ceiling', path: 'limits.maxSteps' });
    expect(await failure(runner.run(loop({}, { limits: { deadlineMs: 0 } })))).toEqual({ code: 'invalid-limits', path: 'limits.deadlineMs' });
    expect(await failure(runner.run(loop({}, { limits: { maxEdges: 2.5 } })))).toEqual({ code: 'invalid-limits', path: 'limits.maxEdges' });
    expect(await failure(runner.run(loop({}, { limits: { other: 1 } })))).toEqual({ code: 'invalid-limits', path: 'limits.other' });
    expect(await failure(runner.run(loop({}, { limits: [1] })))).toEqual({ code: 'invalid-limits', path: 'limits' });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('the size of the input', () => {
  const incomplete = [{ intermediary: elementRef('t'), reasons: ['leg-missing' as const] }];
  const big = buildProjection({ nodes, edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c')], incompleteLinks: incomplete });

  it('is refused past maxElements or maxEdges before the algorithm is called, with only the pre-run skipped', async () => {
    const spy = vi.fn();
    const runner = make({ ...createLoopSample(), run: spy });
    const elements = await runner.run(loop({}, { limits: { maxElements: 2 } }, big));
    expect(elements.completion).toEqual({ status: 'refused', code: 'limit-elements' });
    expect(elements.findings).toEqual([]);
    expect(elements.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
    expect((await runner.run(loop({}, { limits: { maxEdges: 1 } }, big))).completion).toEqual({ status: 'refused', code: 'limit-edges' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('is refused with the first code of one order when several apply: cancelled, elements, edges, member data', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const runner = make();
    const tight = { limits: { maxElements: 2, maxEdges: 1 } };
    expect((await runner.run(loop({}, { ...tight, signal: aborted.signal }))).completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect((await runner.run(loop({}, tight))).completion).toEqual({ status: 'refused', code: 'limit-elements' });
    expect((await runner.run(loop({}, { limits: { maxEdges: 1 } }))).completion).toEqual({ status: 'refused', code: 'limit-edges' });
    const folded = buildProjection({ nodes, edges: [{ ref: { form: 'aggregate', sourceId: 'analysis-source', type: 'link-kind', from: elementRef('a'), to: elementRef('b') }, from: elementRef('a'), to: elementRef('b'), direction: 'directed', memberCount: { quality: 'exact', value: 2, scope: 'members' }, memberData: 'none' }, storedEdge('e1', 'b', 'c')] });
    const refused = await runner.run({ algorithm: 'sample_member_degree', version: '1.0.0', projection: folded, limits: { maxEdges: 1 } });
    expect(refused.completion).toEqual({ status: 'refused', code: 'limit-edges' });
  });
});

describe('the work limits an algorithm counts', () => {
  it.each([
    ['steps', 'limit-steps', { maxSteps: 3 }],
    ['cycles', 'limit-cycles', { maxCycles: 3 }],
    ['path', 'limit-path-length', { maxPathLength: 3 }],
  ] as const)('gives a partial result past the %s limit, with the work not done labelled', async (unit, code, limits) => {
    const result = await make().run(loop({ batches: 8, unit }, { limits }));
    expect(result.completion).toEqual({ status: 'partial', notDone: [{ code, count: { quality: 'lowerBound', value: 5, scope: 'input' } }] });
    expect(result.findings).toHaveLength(1);
  });

  it('is complete when the work stays inside the limit', async () => {
    expect((await make().run(loop({ batches: 3 }, { limits: { maxSteps: 3 } }))).completion).toEqual({ status: 'complete' });
  });

  it('gives a refused result with no findings when the algorithm reports nothing worth returning', async () => {
    const result = await make().run(loop({ batches: 8, usable: false }, { limits: { maxSteps: 3 } }));
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(result.findings).toEqual([]);
  });
});

describe('the count of work a limit stopped', () => {
  it.each([
    ['steps', { maxSteps: 2 }],
    ['cycles', { maxCycles: 2 }],
    ['path', { maxPathLength: 2 }],
  ] as const)('is a lower bound past the %s limit, never exact', async (unit, limits) => {
    const result = await make().run(loop({ batches: 6, unit }, { limits }));
    expect(result.completion.status).toBe('partial');
    if (result.completion.status === 'partial') expect(result.completion.notDone[0]?.count).toMatchObject({ quality: 'lowerBound' });
  });

  it.each(['limit-steps', 'limit-cycles', 'limit-path-length'] as const)('is refused as a fault when an algorithm reports an exact count past %s', async (code) => {
    const exactStop = { ...createLoopSample(), run: async () => ({ findings: [], notDone: [{ code, count: { quality: 'exact' as const, value: 3, scope: 'input' } }] }) };
    await expect(make(exactStop).run(loop({}))).rejects.toThrow(/stop-count-exact/);
  });
});
