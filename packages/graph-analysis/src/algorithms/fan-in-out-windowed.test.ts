import { COUNT_SCOPES, type CountLabel, type ProjectionEdge } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from '../runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from '../testing/projections.ts';
import { fanInOut } from './fan-in-out.ts';
import { burstAnswers, burstCase } from '../testing/fan-in-out-cases.ts';
import { fanInOutWindowed } from './fan-in-out-windowed.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOut, fanInOutWindowed]) });
const windowed = (projection: ReturnType<typeof buildProjection>, settings: object) => runner.run({ algorithm: 'fan_in_out_windowed', version: '1.0.0', settings, projection });
const plain = (projection: ReturnType<typeof buildProjection>, settings: object) => runner.run({ algorithm: 'fan_in_out', version: '1.0.0', settings, projection });
const START = '2026-03-01T00:00:00Z';
const END = '2026-03-31T23:59:59Z';
const exact = (value: number): CountLabel => ({ quality: 'exact', value, scope: COUNT_SCOPES.members });
const nodesOf = (...ids: string[]) => ids.map((id) => node(id));
const timed = (id: string, from: string, at: string, extra: object = {}) => storedEdge(id, from, 't', { observedAt: at, ...extra });
const stableOf = (value: unknown): string => (typeof value === 'object' && value !== null && 'stableId' in value && typeof value.stableId === 'string' ? value.stableId : '');
const links = (result: Awaited<ReturnType<typeof windowed>>) => result.findings.map((finding) => finding.counts.find((entry) => entry.name === 'links')?.count);
const stored = (stableId: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });
const aggregate = (kind: string, from: string, memberIds: readonly string[], memberTime: string | undefined, memberData: 'complete' | 'partial' | 'none' = 'complete'): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: kind, from: elementRef(from), to: elementRef('t') },
  from: elementRef(from),
  to: elementRef('t'),
  direction: 'directed',
  memberCount: exact(memberData === 'complete' ? memberIds.length : memberIds.length + 3),
  memberData,
  ...(memberIds.length === 0 ? {} : { members: memberIds.map((id) => ({ ref: stored(id), ...(memberTime === undefined ? {} : { observedAt: memberTime }) })) }),
});

describe('fan_in_out_windowed', () => {
  it('counts a link inside the window with both bounds inclusive at full fraction precision', async () => {
    const edges = [timed('at-start', 'a', START), timed('at-end', 'b', END), timed('before', 'c', '2026-02-28T23:59:59.999999999Z'), timed('after', 'd', '2026-03-31T23:59:59.000000001Z'), timed('inside', 'e', '2026-03-15T00:00:00Z')];
    const result = await windowed(buildProjection({ nodes: nodesOf('a', 'b', 'c', 'd', 'e', 't'), edges }), { minLinks: 1, direction: 'in', windowStart: START, windowEnd: END });
    expect(links(result)).toEqual([exact(3)]);
  });

  it('leaves the window open on the side not set, and refuses settings with neither bound', async () => {
    const projection = buildProjection({ nodes: nodesOf('a', 'b', 't'), edges: [timed('old', 'a', '2020-01-01T00:00:00Z'), timed('new', 'b', '2030-01-01T00:00:00Z')] });
    expect(links(await windowed(projection, { minLinks: 1, direction: 'in', windowStart: '2025-01-01T00:00:00Z' }))).toEqual([exact(1)]);
    expect(links(await windowed(projection, { minLinks: 1, direction: 'in', windowEnd: '2025-01-01T00:00:00Z' }))).toEqual([exact(1)]);
    await expect(windowed(projection, { minLinks: 1 })).rejects.toMatchObject({ code: 'invalid-settings' });
  });

  it('does not count a directed edge of the role with no time and reports it once as missing-time, reading no undirected or other-role edge', async () => {
    const edges = [storedEdge('no-time', 'a', 't', { role: 'link-a' }), timed('ok', 'b', '2026-03-10T00:00:00Z', { role: 'link-a' }), storedEdge('undirected', 'c', 't', { role: 'link-a', direction: 'undirected' }), storedEdge('other', 'd', 't', { role: 'other' })];
    const result = await windowed(buildProjection({ nodes: nodesOf('a', 'b', 'c', 'd', 't'), edges }), { minLinks: 1, direction: 'in', linkRole: 'link-a', windowStart: START, windowEnd: END });
    expect(links(result)).toEqual([exact(1)]);
    expect(result.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('counts the listed members of a complete folded edge by their own times, cites their stored references and counts an untimed member as missing-time', async () => {
    const inside = aggregate('k1', 'a', ['m1', 'm2'], '2026-03-05T00:00:00Z');
    const outside = aggregate('k2', 'b', ['m3'], '2020-03-05T00:00:00Z');
    const untimed = aggregate('k3', 'c', ['m4'], undefined);
    const result = await windowed(buildProjection({ nodes: nodesOf('a', 'b', 'c', 't'), edges: [inside, outside, untimed] }), { minLinks: 1, direction: 'in', windowStart: START, windowEnd: END });
    expect(links(result)).toEqual([exact(2)]);
    expect(result.findings[0]?.evidence).toEqual([stored('m1'), stored('m2')]);
    expect(result.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('counts a reference once when it is both a stored edge and an aggregate member, with the stored edge supplying the facts, in either listing order', async () => {
    const top = storedEdge('m1', 'a', 't', { observedAt: '2026-03-05T00:00:00Z' });
    const projectionOf = (edges: ProjectionEdge[]) => buildProjection({ nodes: nodesOf('a', 't'), edges });
    const edges = [aggregate('k', 'a', ['m1'], undefined), top];
    const forward = await windowed(projectionOf(edges), { minLinks: 1, direction: 'in', windowStart: START, windowEnd: END });
    const backward = await windowed(projectionOf([...edges].reverse()), { minLinks: 1, direction: 'in', windowStart: START, windowEnd: END });
    expect(links(forward)).toEqual([exact(1)]);
    expect(forward.findings[0]?.evidence).toEqual([top.ref]);
    expect(forward.skipped).toEqual([]);
    expect(serializeAnalysisResult(backward)).toBe(serializeAnalysisResult(forward));
  });

  it('keeps one copy of a member listed by two folded edges', async () => {
    const edges = [aggregate('k1', 'a', ['m1'], '2026-03-05T00:00:00Z'), aggregate('k2', 'a', ['m1'], '2026-03-06T00:00:00Z')];
    const result = await windowed(buildProjection({ nodes: nodesOf('a', 't'), edges }), { minLinks: 1, direction: 'in', windowStart: START, windowEnd: END });
    expect(links(result)).toEqual([exact(1)]);
    expect(result.findings[0]?.evidence).toHaveLength(1);
  });

  it('is partial with member-data-unavailable when a folded edge has partial or no member data and another edge remains, and refused when nothing remains', async () => {
    const left = await windowed(buildProjection({ nodes: nodesOf('a', 'b', 'c', 't'), edges: [timed('ok', 'a', '2026-03-10T00:00:00Z'), aggregate('k1', 'b', ['m1'], '2026-03-05T00:00:00Z', 'partial'), aggregate('k2', 'c', [], undefined, 'none')] }), { minLinks: 1, direction: 'in', windowStart: START, windowEnd: END });
    expect(left.completion).toMatchObject({ status: 'partial' });
    expect(JSON.stringify(left.completion)).toContain('member-data-unavailable');
    expect(links(left)).toEqual([exact(1)]);
    const none = await windowed(buildProjection({ nodes: nodesOf('b', 't'), edges: [aggregate('k2', 'b', [], undefined, 'none')] }), { minLinks: 1, windowStart: START });
    expect(none.completion).toEqual({ status: 'refused', code: 'member-data-unavailable' });
  });

  it('reads no time and gives no findings for a reversed window, and the runner completion stands', async () => {
    const settings = { minLinks: 1, windowStart: END, windowEnd: START };
    const edges = [storedEdge('no-time', 'a', 't'), timed('ok', 'b', '2026-03-10T00:00:00Z')];
    const complete = await windowed(buildProjection({ nodes: nodesOf('a', 'b', 't'), edges }), settings);
    expect(complete.findings).toEqual([]);
    expect(complete.skipped).toEqual([]);
    expect(complete.completion).toEqual({ status: 'complete' });
    const withheld = await windowed(buildProjection({ nodes: nodesOf('a', 'b', 't'), edges: [...edges, aggregate('k', 'a', [], undefined, 'none')] }), settings);
    expect(withheld.completion).toMatchObject({ status: 'partial' });
    expect(withheld.findings).toEqual([]);
    const all = await windowed(buildProjection({ nodes: nodesOf('a', 't'), edges: [aggregate('k', 'a', [], undefined, 'none')] }), settings);
    expect(all.completion).toEqual({ status: 'refused', code: 'member-data-unavailable' });
  });

  it('reads no time through fan_in_out, which has no window', async () => {
    const result = await plain(buildProjection({ nodes: nodesOf('a', 't'), edges: [storedEdge('no-time', 'a', 't')] }), { minLinks: 1 });
    expect(result.skipped).toEqual([]);
  });

  it('refuses malformed window text from the settings schema before the algorithm is called, and a day that does not exist from the algorithm with the path of the setting', async () => {
    const spy = vi.fn(fanInOutWindowed.run);
    const spied = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...fanInOutWindowed, run: spy }]) });
    const request = (settings: object) => spied.run({ algorithm: 'fan_in_out_windowed', version: '1.0.0', settings, projection: buildProjection({ nodes: nodesOf('a', 't'), edges: [timed('e', 'a', START)] }) });
    await expect(request({ minLinks: 1, windowStart: 'tomorrow' })).rejects.toMatchObject({ code: 'invalid-settings' });
    expect(spy).not.toHaveBeenCalled();
    await expect(request({ minLinks: 1, windowStart: '2027-02-29T00:00:00Z' })).rejects.toMatchObject({ code: 'invalid-settings', path: 'settings.windowStart' });
    await expect(request({ minLinks: 1, windowEnd: '2027-02-29T00:00:00Z' })).rejects.toMatchObject({ code: 'invalid-settings', path: 'settings.windowEnd' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it.each([1, 42, 4294967295])('finds the planted burst inside the window, and the unwindowed run also counts the older links, for seed %i', async (seed) => {
    const projection = generate(seed, [...defaultCases, burstCase]).cases.find((fixture) => fixture.name === 'fan-burst-hub')?.projection;
    if (projection === undefined) throw new Error('the case is missing');
    const hub = projection.nodes[0]?.ref.stableId ?? '';
    const answer = burstAnswers.get(hub);
    if (answer === undefined) throw new Error('no answer for the hub');
    const cites = (result: Awaited<ReturnType<typeof windowed>>) => result.findings.flatMap((finding) => finding.evidence.map((ref) => (ref.form === 'stored' ? ref.stableId : ''))).sort();
    const inWindow = await windowed(projection, { minLinks: 1, direction: 'in', ...answer.window });
    expect(links(inWindow)).toEqual([exact(answer.inside.length)]);
    expect(inWindow.findings.map((finding) => [stableOf(finding.payload['node']), finding.payload['direction'], finding.payload['status'], finding.counts.find((entry) => entry.name === 'counterparts')?.count])).toEqual([[hub, 'in', 'fan', { quality: 'exact', value: answer.inside.length, scope: 'input' }]]);
    expect(cites(inWindow)).toEqual([...answer.inside].sort());
    const all = await plain(projection, { minLinks: 1, direction: 'in' });
    expect(links(all)).toEqual([exact(answer.inside.length + answer.outside.length)]);
    expect(cites(all)).toEqual([...answer.inside, ...answer.outside].sort());
  });
});
