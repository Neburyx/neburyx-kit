import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from '../runner.ts';
import { buildProjection, node, storedEdge } from '../testing/projections.ts';
import { movementAnswers, movementCase } from '../testing/rapid-movement-cases.ts';
import { rapidMovement } from './rapid-movement.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([rapidMovement]) });
const WINDOW = { windowStart: '0001-01-01T00:00:00Z' };
const run = (projection: ReturnType<typeof buildProjection>, settings: object) => runner.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: { ...WINDOW, ...settings }, projection });
const move = (id: string, from: string, to: string, at: string, value: string, extra: object = {}): ProjectionEdge => storedEdge(id, from, to, { observedAt: at, amount: { value, unit: 'XU' }, ...extra });
const nodesOf = (...ids: string[]) => ids.map((id) => node(id));
const stableOf = (value: unknown): string => (typeof value === 'object' && value !== null && 'stableId' in value && typeof value.stableId === 'string' ? value.stableId : '');
const summary = (result: Awaited<ReturnType<typeof run>>) =>
  result.findings.map((finding) => ({ node: stableOf(finding.payload['node']), unit: finding.payload['unit'], moved: finding.payload['moved'], counts: Object.fromEntries(finding.counts.map((entry) => [entry.name, entry.count.quality === 'exact' ? entry.count.value : -1])) }));
const stableIds = (result: Awaited<ReturnType<typeof run>>) => result.findings.map((finding) => finding.evidence.map((ref) => (ref.form === 'stored' ? ref.stableId : '')));
const T0 = '2026-03-01T00:00:00Z';

describe('rapid_movement on single edges', () => {
  it('finds a node that receives value and sends it on within the delay, citing both edges in canonical order, and not a node that only receives or only sends', async () => {
    const edges = [move('a-in', 's', 'p', T0, '100'), move('a-out', 'p', 'd', '2026-03-01T00:00:30Z', '60')];
    const result = await run(buildProjection({ nodes: nodesOf('s', 'p', 'd'), edges }), { maxDelaySeconds: 60 });
    expect(summary(result)).toEqual([{ node: 'p', unit: 'XU', moved: { value: '60', unit: 'XU' }, counts: { inLinks: 1, outLinks: 1 } }]);
    expect(stableIds(result)).toEqual([['a-in', 'a-out']]);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it.each([
    ['exactly at the delay', '2026-03-01T00:01:00Z', 1],
    ['one nanosecond past the delay', '2026-03-01T00:01:00.000000001Z', 0],
    ['before every inflow', '2026-02-28T23:59:59Z', 0],
  ])('treats an outflow %s: %i finding(s)', async (_name, outAt, expected) => {
    const edges = [move('i', 's', 'p', T0, '10'), move('o', 'p', 'd', outAt, '10')];
    const result = await run(buildProjection({ nodes: nodesOf('s', 'p', 'd'), edges }), { maxDelaySeconds: 60 });
    expect(result.findings).toHaveLength(expected);
    if (expected === 0) expect(result.findings.flatMap((finding) => finding.evidence)).toEqual([]);
  });

  it.each([
    ['across a 29 February', '2028-02-29T23:59:59Z', '2028-03-01T00:00:01Z', 2, 1],
    ['across a year boundary', '2026-12-31T23:59:59Z', '2027-01-01T00:00:00Z', 1, 0],
    ['in a year below 0100', '0099-12-31T23:59:59.5Z', '0100-01-01T00:00:00Z', 1, 0],
  ])('compares the delay exactly %s', async (_name, inAt, outAt, enough, tooShort) => {
    const projection = buildProjection({ nodes: nodesOf('s', 'p', 'd'), edges: [move('i', 's', 'p', inAt, '5'), move('o', 'p', 'd', outAt, '5')] });
    expect((await run(projection, { maxDelaySeconds: enough })).findings).toHaveLength(1);
    expect((await run(projection, { maxDelaySeconds: tooShort })).findings).toHaveLength(0);
  });

  it('uses inflows with the same instant in canonical key order, whichever order they are listed in', async () => {
    const edges = [move('i-b', 's2', 'p', T0, '7'), move('i-a', 's1', 'p', T0, '3'), move('o', 'p', 'd', '2026-03-01T00:00:10Z', '5')];
    const forward = await run(buildProjection({ nodes: nodesOf('s1', 's2', 'p', 'd'), edges }), { maxDelaySeconds: 60 });
    const backward = await run(buildProjection({ nodes: nodesOf('s1', 's2', 'p', 'd').reverse(), edges: [...edges].reverse() }), { maxDelaySeconds: 60 });
    expect(stableIds(forward)).toEqual([['i-a', 'i-b', 'o']]);
    expect(summary(forward)[0]?.moved).toEqual({ value: '5', unit: 'XU' });
    expect(serializeAnalysisResult(backward)).toBe(serializeAnalysisResult(forward));
  });

  it('uses each inflow at most once when amounts differ, and filters by minAmount of its own unit only', async () => {
    const larger = [move('i', 's', 'p', T0, '4'), move('o', 'p', 'd', '2026-03-01T00:00:05Z', '9')];
    expect(summary(await run(buildProjection({ nodes: nodesOf('s', 'p', 'd'), edges: larger }), { maxDelaySeconds: 60 }))[0]?.moved).toEqual({ value: '4', unit: 'XU' });
    const several = [move('i', 's', 'p', T0, '10'), move('o1', 'p', 'd1', '2026-03-01T00:00:05Z', '4'), move('o2', 'p', 'd2', '2026-03-01T00:00:06Z', '9')];
    const split = await run(buildProjection({ nodes: nodesOf('s', 'p', 'd1', 'd2'), edges: several }), { maxDelaySeconds: 60 });
    expect(summary(split)[0]).toMatchObject({ moved: { value: '10', unit: 'XU' }, counts: { inLinks: 1, outLinks: 2 } });
    const many = [move('i1', 's1', 'p', T0, '3'), move('i2', 's2', 'p', '2026-03-01T00:00:01Z', '3'), move('o', 'p', 'd', '2026-03-01T00:00:05Z', '5')];
    const merged = await run(buildProjection({ nodes: nodesOf('s1', 's2', 'p', 'd'), edges: many }), { maxDelaySeconds: 60 });
    expect(summary(merged)[0]).toMatchObject({ moved: { value: '5', unit: 'XU' }, counts: { inLinks: 2, outLinks: 1 } });
    const projection = buildProjection({ nodes: nodesOf('s', 'p', 'd'), edges: [move('i', 's', 'p', T0, '4'), move('o', 'p', 'd', '2026-03-01T00:00:05Z', '4')] });
    expect((await run(projection, { maxDelaySeconds: 60, minAmount: { value: '5', unit: 'XU' } })).findings).toEqual([]);
    expect((await run(projection, { maxDelaySeconds: 60, minAmount: { value: '4', unit: 'XU' } })).findings).toHaveLength(1);
    expect((await run(projection, { maxDelaySeconds: 60, minAmount: { value: '500', unit: 'OTHER' } })).findings).toHaveLength(1);
  });

  it('takes part only with a directed edge of the role, an amount and two different endpoints, and every directed edge with an amount when no role is set', async () => {
    const edges = [
      move('i', 's', 'p', T0, '5', { role: 'link-a' }),
      move('o', 'p', 'd', '2026-03-01T00:00:05Z', '5', { role: 'link-a' }),
      move('o-other', 'p', 'd2', '2026-03-01T00:00:06Z', '5', { role: 'link-b' }),
      move('o-none', 'p', 'd3', '2026-03-01T00:00:07Z', '5'),
      move('o-undirected', 'p', 'd4', '2026-03-01T00:00:08Z', '5', { role: 'link-a', direction: 'undirected' }),
      move('o-self', 'p', 'p', '2026-03-01T00:00:09Z', '5', { role: 'link-a' }),
      storedEdge('o-no-amount', 'p', 'd5', { observedAt: '2026-03-01T00:00:10Z', role: 'link-a' }),
    ];
    const projection = buildProjection({ nodes: nodesOf('s', 'p', 'd', 'd2', 'd3', 'd4', 'd5'), edges });
    expect(stableIds(await run(projection, { maxDelaySeconds: 60, linkRole: 'link-a' }))).toEqual([['i', 'o']]);
    const roleless = await run(projection, { maxDelaySeconds: 60 });
    expect(summary(roleless)[0]?.counts).toEqual({ inLinks: 1, outLinks: 1 });
  });

  it('rejects settings the schema does not allow without calling the algorithm, and accepts the largest delay', async () => {
    const spy = vi.fn(rapidMovement.run);
    const spied = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...rapidMovement, run: spy }]) });
    const projection = buildProjection({ nodes: nodesOf('s', 'p'), edges: [move('i', 's', 'p', T0, '1')] });
    const request = (settings: object) => spied.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: { ...WINDOW, ...settings }, projection });
    for (const settings of [{}, { maxDelaySeconds: -1 }, { maxDelaySeconds: 1.5 }, { maxDelaySeconds: 31_536_001 }, { maxDelaySeconds: 1, minAmount: { value: '1.50', unit: 'XU' } }, { maxDelaySeconds: 1, minAmount: { value: '1' } }, { maxDelaySeconds: 1, linkRole: '' }, { maxDelaySeconds: 1, extra: 1 }]) {
      await expect(request(settings)).rejects.toMatchObject({ code: 'invalid-settings' });
    }
    expect(spy).not.toHaveBeenCalled();
    await expect(request({ maxDelaySeconds: 31_536_000 })).resolves.toMatchObject({ completion: { status: 'complete' } });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('gives the same bytes whatever the order of nodes and edges', async () => {
    const edges = [move('a-in', 's', 'p', T0, '100'), move('a-out', 'p', 'd', '2026-03-01T00:00:30Z', '60'), move('b-in', 's', 'q', T0, '9'), move('b-out', 'q', 'd', '2026-03-01T00:00:03Z', '9')];
    const nodes = nodesOf('s', 'p', 'q', 'd');
    const forward = await run(buildProjection({ nodes, edges }), { maxDelaySeconds: 60 });
    const backward = await run(buildProjection({ nodes: [...nodes].reverse(), edges: [...edges].reverse() }), { maxDelaySeconds: 60 });
    expect(forward.findings).toHaveLength(2);
    expect(serializeAnalysisResult(backward)).toBe(serializeAnalysisResult(forward));
  });

  it.each([1, 42, 4294967295])('finds the planted pass-through nodes of a generated case with seed %i and no others', async (seed) => {
    const projection = generate(seed, [...defaultCases, movementCase]).cases.find((fixture) => fixture.name === 'rapid-movement')?.projection;
    if (projection === undefined) throw new Error('the case is missing');
    const tag = projection.nodes.map((entry) => entry.ref.stableId).find((id) => /^p[0-9a-f]{4}0$/u.test(id))?.slice(1, 5) ?? '';
    const answer = movementAnswers.get(tag);
    if (answer === undefined) throw new Error('no answer for the case');
    const result = await run(projection, { maxDelaySeconds: answer.delaySeconds, ...answer.window });
    expect(summary(result)).toEqual(answer.passThrough.map((hub) => ({ node: hub.node, unit: 'XU', moved: { value: String(hub.moved), unit: 'XU' }, counts: { inLinks: 1, outLinks: 1 } })));
    expect(stableIds(result)).toEqual(answer.passThrough.map((hub) => [hub.inEdge, hub.outEdge].sort()));
    expect(result.input).toEqual({ scope: 'input', retrieved: { ...projection.coverage.retrieved, scope: 'input' }, notRetrieved: projection.coverage.notRetrieved, uncounted: projection.coverage.uncounted });
  });
});
