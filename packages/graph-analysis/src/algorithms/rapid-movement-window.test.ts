import { COUNT_SCOPES, type CountLabel, type ProjectionEdge } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from '../runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from '../testing/projections.ts';
import { windowedMovementAnswers, windowedMovementCase } from '../testing/rapid-movement-cases.ts';
import { rapidMovement } from './rapid-movement.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([rapidMovement]) });
const run = (projection: ReturnType<typeof buildProjection>, settings: object) => runner.run({ algorithm: 'rapid_movement', version: '1.0.0', settings, projection });
const START = '2026-03-01T00:00:00Z';
const END = '2026-03-31T23:59:59Z';
const WINDOW = { windowStart: START, windowEnd: END };
const move = (id: string, from: string, to: string, at: string | undefined, value: string, unit = 'XU', extra: object = {}): ProjectionEdge => storedEdge(id, from, to, { ...(at === undefined ? {} : { observedAt: at }), amount: { value, unit }, ...extra });
const nodesOf = (...ids: string[]) => ids.map((id) => node(id));
const stableOf = (value: unknown): string => (typeof value === 'object' && value !== null && 'stableId' in value && typeof value.stableId === 'string' ? value.stableId : '');
const moved = (result: Awaited<ReturnType<typeof run>>) => result.findings.map((finding) => `${stableOf(finding.payload['node'])}/${String(finding.payload['unit'])}/${movedValue(finding.payload['moved'])}`);
const movedValue = (value: unknown): string => (typeof value === 'object' && value !== null && 'value' in value && 'unit' in value ? `${String(value.value)} ${String(value.unit)}` : '');
const passes = (inAt: string, outAt: string, value = '5'): ProjectionEdge[] => [move('i', 's', 'p', inAt, value), move('o', 'p', 'd', outAt, value)];
const projectionOf = (edges: ProjectionEdge[]) => buildProjection({ nodes: nodesOf('s', 'p', 'd'), edges });
const stored = (stableId: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId });
const exact = (value: number): CountLabel => ({ quality: 'exact', value, scope: COUNT_SCOPES.members });
const folded = (kind: string, from: string, to: string, members: readonly { id: string; at?: string; value?: string }[], memberData: 'complete' | 'partial' | 'none' = 'complete'): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: kind, from: elementRef(from), to: elementRef(to) },
  from: elementRef(from),
  to: elementRef(to),
  direction: 'directed',
  memberCount: exact(memberData === 'complete' ? members.length : members.length + 3),
  memberData,
  ...(members.length === 0 ? {} : { members: members.map((member) => ({ ref: stored(member.id), ...(member.at === undefined ? {} : { observedAt: member.at }), ...(member.value === undefined ? {} : { amount: { value: member.value, unit: 'XU' } }) })) }),
});

describe('rapid_movement and the window', () => {
  it('counts an edge only when its time is inside the window, both bounds inclusive at full fraction precision, and leaves the window open on a side not set', async () => {
    const at = (inAt: string, outAt: string) => run(projectionOf(passes(inAt, outAt)), { maxDelaySeconds: 3600, ...WINDOW });
    expect((await at(START, '2026-03-01T00:00:05Z')).findings).toHaveLength(1);
    expect((await at('2026-03-31T23:59:54Z', END)).findings).toHaveLength(1);
    expect((await at('2026-02-28T23:59:59.999999999Z', '2026-03-01T00:00:01Z')).findings).toHaveLength(0);
    expect((await at('2026-03-31T23:59:58Z', '2026-03-31T23:59:59.000000001Z')).findings).toHaveLength(0);
    const open = projectionOf(passes('2020-01-01T00:00:00Z', '2020-01-01T00:00:10Z'));
    expect((await run(open, { maxDelaySeconds: 60, windowStart: '2019-01-01T00:00:00Z' })).findings).toHaveLength(1);
    expect((await run(open, { maxDelaySeconds: 60, windowEnd: '2021-01-01T00:00:00Z' })).findings).toHaveLength(1);
    await expect(run(open, { maxDelaySeconds: 60 })).rejects.toMatchObject({ code: 'invalid-settings' });
  });

  it('does not count a directed edge with an amount and no time and reports it once as missing-time, reading no other edge for time', async () => {
    const edges = [move('no-time', 's', 'p', undefined, '5'), move('i', 's2', 'p', '2026-03-10T00:00:00Z', '5'), move('o', 'p', 'd', '2026-03-10T00:00:05Z', '5'), storedEdge('no-amount', 'x', 'p'), move('undirected', 'y', 'p', undefined, '5', 'XU', { direction: 'undirected' }), move('other-role', 'z', 'p', undefined, '5', 'XU', { role: 'link-b' })];
    const result = await run(buildProjection({ nodes: nodesOf('s', 's2', 'p', 'd', 'x', 'y', 'z'), edges }), { maxDelaySeconds: 60, linkRole: 'link-a', ...WINDOW });
    expect(result.findings).toHaveLength(0);
    const roleless = await run(buildProjection({ nodes: nodesOf('s', 's2', 'p', 'd', 'x', 'y', 'z'), edges }), { maxDelaySeconds: 60, ...WINDOW });
    expect(roleless.findings).toHaveLength(1);
    expect(roleless.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }]);
  });

  it('reads no time and gives no findings for a reversed window, and the runner completion stands', async () => {
    const settings = { maxDelaySeconds: 60, windowStart: END, windowEnd: START };
    const edges = [move('no-time', 's', 'p', undefined, '5'), ...passes('2026-03-10T00:00:00Z', '2026-03-10T00:00:05Z')];
    const complete = await run(projectionOf(edges), settings);
    expect(complete.findings).toEqual([]);
    expect(complete.skipped).toEqual([]);
    expect(complete.completion).toEqual({ status: 'complete' });
    const withheld = await run(projectionOf([...edges, folded('k', 's', 'd', [], 'none')]), settings);
    expect(withheld.completion).toMatchObject({ status: 'partial' });
    const all = await run(projectionOf([folded('k', 's', 'd', [], 'none')]), settings);
    expect(all.completion).toEqual({ status: 'refused', code: 'member-data-unavailable' });
  });
});

describe('rapid_movement and units', () => {
  it('matches each unit on its own: an inflow of one unit never feeds an outflow of another, and a node with two units gets a finding per unit', async () => {
    const edges = [move('i1', 's', 'p', '2026-03-10T00:00:00Z', '5', 'XU'), move('o1', 'p', 'd', '2026-03-10T00:00:05Z', '5', 'YU'), move('i2', 's', 'p', '2026-03-10T00:00:01Z', '8', 'YU'), move('o2', 'p', 'd', '2026-03-10T00:00:06Z', '3', 'YU'), move('i3', 's', 'p', '2026-03-10T00:00:02Z', '2', 'XU'), move('o3', 'p', 'd', '2026-03-10T00:00:07Z', '2', 'XU')];
    const result = await run(projectionOf(edges), { maxDelaySeconds: 60, ...WINDOW });
    expect(moved(result)).toEqual(['p/XU/2 XU', 'p/YU/8 YU']);
  });

  it('adds amounts as exact decimals in the canonical form, with no rounding', async () => {
    const sum = async (values: [string, string][]) => {
      const edges = values.flatMap(([received, sent], index) => [move(`i${index}`, `s${index}`, 'p', '2026-03-10T00:00:00Z', received), move(`o${index}`, 'p', `d${index}`, '2026-03-10T00:00:05Z', sent)]);
      const nodeIds = values.flatMap((_, index) => [`s${index}`, `d${index}`]);
      return moved(await run(buildProjection({ nodes: nodesOf('p', ...nodeIds), edges }), { maxDelaySeconds: 60, ...WINDOW }));
    };
    expect(await sum([['0.1', '0.1'], ['0.2', '0.2']])).toEqual(['p/XU/0.3 XU']);
    expect(await sum([['1.5', '1.5'], ['1.5', '1.5']])).toEqual(['p/XU/3 XU']);
    expect(await sum([['123456789012345678901234567890.123456789', '1']])).toEqual(['p/XU/1 XU']);
    expect(await sum([['123456789012345678901234567890.123', '123456789012345678901234567890.125']])).toEqual(['p/XU/123456789012345678901234567890.123 XU']);
  });
});

describe('rapid_movement and folded edges', () => {
  it('takes the listed members of a complete folded edge by their own time and amount, counts a member with an amount and no time as missing-time, and does not read a member with no amount', async () => {
    const edges = [folded('k1', 's', 'p', [{ id: 'm1', at: '2026-03-10T00:00:00Z', value: '5' }, { id: 'm2', value: '5' }, { id: 'm3', at: '2026-03-10T00:00:01Z' }]), move('o', 'p', 'd', '2026-03-10T00:00:05Z', '5')];
    const result = await run(projectionOf(edges), { maxDelaySeconds: 60, ...WINDOW });
    expect(moved(result)).toEqual(['p/XU/5 XU']);
    expect(result.findings[0]?.evidence).toEqual([stored('m1'), edges[1]?.ref]);
    expect(result.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('counts a reference once when it is both a stored edge and a member, with the stored edge supplying the facts, in either listing order', async () => {
    const top = move('m1', 's', 'p', '2026-03-10T00:00:00Z', '5');
    const edges = [folded('k', 's', 'p', [{ id: 'm1', value: '5' }]), top, move('o', 'p', 'd', '2026-03-10T00:00:05Z', '5')];
    const forward = await run(projectionOf(edges), { maxDelaySeconds: 60, ...WINDOW });
    const backward = await run(projectionOf([...edges].reverse()), { maxDelaySeconds: 60, ...WINDOW });
    expect(forward.findings).toHaveLength(1);
    expect(forward.findings[0]?.evidence).toEqual([top.ref, edges[2]?.ref]);
    expect(forward.skipped).toEqual([]);
    expect(serializeAnalysisResult(backward)).toBe(serializeAnalysisResult(forward));
  });

  it('is partial with member-data-unavailable when a folded edge has partial or no member data and another edge remains, and refused when nothing remains', async () => {
    const left = await run(projectionOf([...passes('2026-03-10T00:00:00Z', '2026-03-10T00:00:05Z'), folded('k1', 's', 'p', [{ id: 'm1', at: '2026-03-10T00:00:00Z', value: '5' }], 'partial'), folded('k2', 's', 'd', [], 'none')]), { maxDelaySeconds: 60, ...WINDOW });
    expect(left.completion).toMatchObject({ status: 'partial' });
    expect(JSON.stringify(left.completion)).toContain('member-data-unavailable');
    expect(left.findings).toHaveLength(1);
    const none = await run(projectionOf([folded('k2', 's', 'd', [], 'none')]), { maxDelaySeconds: 60, windowStart: START });
    expect(none.completion).toEqual({ status: 'refused', code: 'member-data-unavailable' });
  });
});

describe('rapid_movement and the window settings', () => {
  it('refuses malformed window text from the settings schema before the algorithm is called, and a day that does not exist from the algorithm with the path of the setting', async () => {
    const spy = vi.fn(rapidMovement.run);
    const spied = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...rapidMovement, run: spy }]) });
    const request = (settings: object) => spied.run({ algorithm: 'rapid_movement', version: '1.0.0', settings, projection: projectionOf(passes(START, '2026-03-01T00:00:05Z')) });
    await expect(request({ maxDelaySeconds: 1, windowStart: 'tomorrow' })).rejects.toMatchObject({ code: 'invalid-settings' });
    expect(spy).not.toHaveBeenCalled();
    await expect(request({ maxDelaySeconds: 1, windowStart: '2027-02-29T00:00:00Z' })).rejects.toMatchObject({ code: 'invalid-settings', path: 'settings.windowStart' });
    await expect(request({ maxDelaySeconds: 1, windowEnd: '2027-02-29T00:00:00Z' })).rejects.toMatchObject({ code: 'invalid-settings', path: 'settings.windowEnd' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it.each([1, 42, 4294967295])('finds the planted movement of the window of a generated case with seed %i, per unit, and the whole record for a window that holds everything', async (seed) => {
    const projection = generate(seed, [...defaultCases, windowedMovementCase]).cases.find((fixture) => fixture.name === 'rapid-movement-window')?.projection;
    if (projection === undefined) throw new Error('the case is missing');
    const tag = projection.nodes.map((entry) => entry.ref.stableId).find((id) => /^w[0-9a-f]{4}$/u.test(id))?.slice(1) ?? '';
    const answer = windowedMovementAnswers.get(tag);
    if (answer === undefined) throw new Error('no answer for the case');
    const expectedOf = (list: typeof answer.inside) => list.map((entry) => `${entry.node}/${entry.unit}/${String(entry.moved)} ${entry.unit}`);
    expect(moved(await run(projection, { maxDelaySeconds: answer.delaySeconds, ...answer.window }))).toEqual(expectedOf(answer.inside));
    expect(moved(await run(projection, { maxDelaySeconds: answer.delaySeconds, windowStart: '2031-01-01T00:00:00Z', windowEnd: '2031-12-31T23:59:59Z' }))).toEqual(expectedOf(answer.everything));
  });
});
