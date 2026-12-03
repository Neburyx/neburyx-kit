import type { ElementRef, ProjectionEdge } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from '../runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_SOURCE } from '../testing/projections.ts';
import { fanInOut } from './fan-in-out.ts';
import { answers, fanCase } from '../testing/fan-in-out-cases.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOut]) });
const run = (projection: ReturnType<typeof buildProjection>, settings: object) => runner.run({ algorithm: 'fan_in_out', version: '1.0.0', settings, projection });
const ids = (letters: readonly string[]) => letters.map((letter) => node(letter));
const stableOf = (value: unknown): string => (typeof value === 'object' && value !== null && 'stableId' in value && typeof value.stableId === 'string' ? value.stableId : '');
const summary = (result: Awaited<ReturnType<typeof run>>) => result.findings.map((finding) => ({ node: stableOf(finding.payload['node']), direction: finding.payload['direction'], status: finding.payload['status'], counts: Object.fromEntries(finding.counts.map((entry) => [entry.name, entry.count])) }));
const fanIn = (target: string, sources: readonly string[], role?: string) => sources.map((source) => storedEdge(`${source}-${target}`, source, target, role === undefined ? {} : { role }));

describe('fan_in_out on single edges', () => {
  it('reports a node with enough incoming links, citing every edge and counting the distinct counterparts', async () => {
    const edges = [...fanIn('t', ['a', 'b', 'c']), storedEdge('dup', 'a', 't')];
    const result = await run(buildProjection({ nodes: ids(['a', 'b', 'c', 't']), edges }), { minLinks: 3, direction: 'in' });
    expect(summary(result)).toEqual([{ node: 't', direction: 'in', status: 'fan', counts: { links: { quality: 'exact', value: 4, scope: 'members' }, counterparts: { quality: 'exact', value: 3, scope: 'input' } } }]);
    expect(result.findings[0]?.evidence).toHaveLength(4);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it('reports a node with enough outgoing links, and both directions in order when none is asked for', async () => {
    const edges = [...fanIn('t', ['a', 'b']), storedEdge('o1', 't', 'c'), storedEdge('o2', 't', 'd')];
    const nodes = ids(['a', 'b', 'c', 'd', 't']);
    expect(summary(await run(buildProjection({ nodes, edges }), { minLinks: 2, direction: 'out' })).map((entry) => `${entry.node}/${entry.direction}`)).toEqual(['t/out']);
    expect(summary(await run(buildProjection({ nodes, edges }), { minLinks: 2 })).map((entry) => `${entry.node}/${entry.direction}`)).toEqual(['t/in', 't/out']);
  });

  it('does not report a node below the threshold, and counts an exact shortfall as nothing', async () => {
    const result = await run(buildProjection({ nodes: ids(['a', 'b', 't']), edges: fanIn('t', ['a', 'b']) }), { minLinks: 3 });
    expect(result.findings).toEqual([]);
  });

  it('counts only the edges of the role asked for', async () => {
    const edges = [...fanIn('t', ['a', 'b'], 'link-a'), ...fanIn('t', ['c'], 'other'), storedEdge('no-role', 'd', 't')];
    const nodes = ids(['a', 'b', 'c', 'd', 't']);
    expect(summary(await run(buildProjection({ nodes, edges }), { minLinks: 2, direction: 'in', linkRole: 'link-a' })).map((entry) => entry.counts['links'])).toEqual([{ quality: 'exact', value: 2, scope: 'members' }]);
    expect((await run(buildProjection({ nodes, edges }), { minLinks: 3, direction: 'in', linkRole: 'link-a' })).findings).toEqual([]);
    expect((await run(buildProjection({ nodes, edges }), { minLinks: 4, direction: 'in' })).findings).toHaveLength(1);
  });

  it('does not count an undirected edge as a link', async () => {
    const edges: ProjectionEdge[] = [...fanIn('t', ['a']), storedEdge('u', 'b', 't', { direction: 'undirected' })];
    expect((await run(buildProjection({ nodes: ids(['a', 'b', 't']), edges }), { minLinks: 2, direction: 'in' })).findings).toEqual([]);
  });

  it('keeps nodes with the same stable ID and different types apart', async () => {
    const other: ElementRef = { sourceId: TEST_SOURCE, entityType: 'other-kind', stableId: 't' };
    const edges: ProjectionEdge[] = [...fanIn('t', ['a', 'b']), { ...storedEdge('x2', 'a', 't'), to: other }];
    const result = await run(buildProjection({ nodes: [...ids(['a', 'b', 't']), { ref: other, role: 'actor', values: [] }], edges }), { minLinks: 2, direction: 'in' });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.payload['node']).toEqual(elementRef('t'));
  });

  it('rejects settings the schema does not allow without calling the algorithm, and takes the largest count as a threshold', async () => {
    const spy = vi.fn(fanInOut.run);
    const spied = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...fanInOut, run: spy }]) });
    const projection = buildProjection({ nodes: ids(['a', 't']), edges: fanIn('t', ['a']) });
    const request = (settings: object) => spied.run({ algorithm: 'fan_in_out', version: '1.0.0', settings, projection });
    for (const settings of [{}, { minLinks: 0 }, { minLinks: 1.5 }, { minLinks: Number.MAX_SAFE_INTEGER + 1 }, { minLinks: 1, direction: 'sideways' }, { minLinks: 1, linkRole: '' }, { minLinks: 1, extra: 1 }]) {
      await expect(request(settings)).rejects.toMatchObject({ code: 'invalid-settings' });
    }
    expect(spy).not.toHaveBeenCalled();
    await expect(request({ minLinks: Number.MAX_SAFE_INTEGER })).resolves.toMatchObject({ completion: { status: 'complete' } });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('gives the same bytes whatever the order of nodes and edges', async () => {
    const edges = [...fanIn('t', ['a', 'b', 'c']), storedEdge('o1', 't', 'd')];
    const nodes = ids(['a', 'b', 'c', 'd', 't']);
    const forward = await run(buildProjection({ nodes, edges }), { minLinks: 1 });
    const backward = await run(buildProjection({ nodes: [...nodes].reverse(), edges: [...edges].reverse() }), { minLinks: 1 });
    expect(serializeAnalysisResult(backward)).toBe(serializeAnalysisResult(forward));
  });

  it.each([1, 42, 4294967295])('finds the hub of a generated case with seed %i, with the answer written from the scenario', async (seed) => {
    const projection = generate(seed, [...defaultCases, fanCase]).cases.find((fixture) => fixture.name === 'fan-hub')?.projection;
    if (projection === undefined) throw new Error('the case is missing');
    const hub = projection.nodes[0]?.ref.stableId ?? '';
    const answer = answers.get(hub);
    if (answer === undefined) throw new Error('no answer for the hub');
    const result = await run(projection, { minLinks: 2, linkRole: 'value-link' });
    expect(summary(result).filter((entry) => entry.node === hub).map((entry) => [entry.direction, entry.counts['links']])).toEqual([
      ['in', { quality: 'exact', value: answer.senders.length, scope: 'members' }],
      ['out', { quality: 'exact', value: answer.receivers.length, scope: 'members' }],
    ]);
    expect(summary(result).map((entry) => `${entry.node}/${entry.direction}/${entry.status}`)).toEqual([`${hub}/in/fan`, `${hub}/out/fan`]);
    const citedBy = (direction: string) => result.findings.filter((finding) => finding.payload['direction'] === direction).flatMap((finding) => finding.evidence.map((ref) => (ref.form === 'stored' ? ref.stableId : ''))).sort();
    expect(citedBy('in')).toEqual([...answer.edgeIds.in].sort());
    expect(citedBy('out')).toEqual([...answer.edgeIds.out].sort());
    expect(summary(result).map((entry) => entry.counts['counterparts'])).toEqual([{ quality: 'exact', value: answer.senders.length, scope: 'input' }, { quality: 'exact', value: answer.receivers.length, scope: 'input' }]);
    expect(result.input).toEqual({ scope: 'input', retrieved: { ...projection.coverage.retrieved, scope: 'input' }, notRetrieved: projection.coverage.notRetrieved, uncounted: projection.coverage.uncounted });
  });
});
