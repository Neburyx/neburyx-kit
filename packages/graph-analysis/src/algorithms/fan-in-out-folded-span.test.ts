import { COUNT_SCOPES, type CountLabel, type ProjectionEdge } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner } from '../runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_SOURCE } from '../testing/projections.ts';
import { fanInOut } from './fan-in-out.ts';
import { fanInOutWindowed, foldedInWindow } from './fan-in-out-windowed.ts';
import { rapidMovement } from './rapid-movement.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOut, fanInOutWindowed, rapidMovement]) });
const START = '2026-03-01T00:00:00Z';
const END = '2026-03-31T23:59:59Z';
const WINDOW = { windowStart: START, windowEnd: END };
const members = (value: number): CountLabel => ({ quality: 'exact', value, scope: COUNT_SCOPES.members });
const atLeastOne: CountLabel = { quality: 'lowerBound', value: 1, scope: COUNT_SCOPES.members };
const unknown: CountLabel = { quality: 'unknown', scope: COUNT_SCOPES.members };

const folded = (from: string, first: string | undefined, last: string | undefined, count = 4, memberData: 'none' | 'partial' = 'none'): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: elementRef(from), to: elementRef('t') },
  from: elementRef(from),
  to: elementRef('t'),
  direction: 'directed',
  ...(first === undefined ? {} : { observedFirst: first }),
  ...(last === undefined ? {} : { observedLast: last }),
  memberCount: members(count),
  memberData,
});

const fanIn = (edges: readonly ProjectionEdge[], settings: object = WINDOW) =>
  runner.run({ algorithm: 'fan_in_out_windowed', version: '1.1.0', settings: { minLinks: 1, direction: 'in', ...settings }, projection: buildProjection({ nodes: ['a', 'b', 'c', 'd', 't'].map((id) => node(id)), edges }) });
const countsOf = async (edges: readonly ProjectionEdge[], settings?: object) => {
  const result = await fanIn(edges, settings);
  const finding = result.findings[0];
  return { result, links: finding?.counts.find((entry) => entry.name === 'links')?.count, counterparts: finding?.counts.find((entry) => entry.name === 'counterparts')?.count, named: finding?.payload['counterparts'], status: finding?.payload['status'] };
};

describe('a folded edge without complete member data, counted by its observed span', () => {
  it('adds nothing when the span misses the window on either side', async () => {
    expect(foldedInWindow({ first: '2026-01-01T00:00:00Z', last: '2026-02-28T23:59:59Z' }, members(4), { start: START, end: END })).toBeUndefined();
    expect(foldedInWindow({ first: '2026-04-01T00:00:00Z', last: '2026-05-01T00:00:00Z' }, members(4), { start: START, end: END })).toBeUndefined();
    const { result } = await countsOf([folded('a', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z')]);
    expect(result.findings).toEqual([]);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it('adds its member count, determined, when the whole span is inside, bounds included', async () => {
    expect(foldedInWindow({ first: START, last: END }, members(4), { start: START, end: END })).toEqual(members(4));
    const { links, counterparts, named } = await countsOf([folded('a', '2026-03-02T00:00:00Z', '2026-03-20T00:00:00Z', 4)]);
    expect(links).toEqual(members(4));
    expect(counterparts).toEqual({ quality: 'exact', value: 1, scope: 'input' });
    expect(named).toEqual([elementRef('a')]);
  });

  it('adds a lower bound of one, determined, when only its first or only its last time is inside', async () => {
    expect(foldedInWindow({ first: '2026-03-30T00:00:00Z', last: '2026-05-01T00:00:00Z' }, members(9), { start: START, end: END })).toEqual(atLeastOne);
    expect(foldedInWindow({ first: '2026-01-01T00:00:00Z', last: '2026-03-02T00:00:00Z' }, members(9), { start: START, end: END })).toEqual(atLeastOne);
    const { links, counterparts, named } = await countsOf([folded('a', '2026-03-30T00:00:00Z', '2026-05-01T00:00:00Z', 9), folded('b', '2026-01-01T00:00:00Z', '2026-03-02T00:00:00Z', 9)]);
    expect(links).toEqual({ quality: 'lowerBound', value: 2, scope: 'members' });
    expect(counterparts).toEqual({ quality: 'exact', value: 2, scope: 'input' });
    expect(named).toEqual([elementRef('a'), elementRef('b')]);
  });

  it('adds an unknown count and an undetermined counterpart when the span reaches past both ends of the window, never splitting the total', async () => {
    expect(foldedInWindow({ first: '2026-01-01T00:00:00Z', last: '2026-05-01T00:00:00Z' }, members(9), { start: START, end: END })).toEqual(unknown);
    const { links, counterparts, named, status } = await countsOf([folded('a', '2026-01-01T00:00:00Z', '2026-05-01T00:00:00Z', 9), storedEdge('one', 'b', 't', { observedAt: '2026-03-10T00:00:00Z' })]);
    expect(links).toEqual({ quality: 'lowerBound', value: 1, scope: 'members' });
    expect(counterparts).toEqual({ quality: 'lowerBound', value: 1, scope: 'input' });
    expect(named).toEqual([elementRef('b')]);
    expect(status).toBe('fan');
  });

  it('gives an undetermined fan, naming no counterpart, when its only link is a span that contains the window', async () => {
    const { links, named, status } = await countsOf([folded('a', '2026-01-01T00:00:00Z', '2026-05-01T00:00:00Z', 9)]);
    expect(links).toEqual({ quality: 'lowerBound', value: 0, scope: 'members' });
    expect(named).toEqual([]);
    expect(status).toBe('undetermined');
  });

  it('adds a determined count of at least one when the whole span is inside but its member count is not determined', async () => {
    const span = { first: '2026-03-05T00:00:00Z', last: '2026-03-20T00:00:00Z' };
    expect(foldedInWindow(span, unknown, { start: START, end: END })).toEqual(atLeastOne);
    expect(foldedInWindow(span, { quality: 'lowerBound', value: 0, scope: COUNT_SCOPES.members }, { start: START, end: END })).toEqual(atLeastOne);
    expect(foldedInWindow(span, { quality: 'estimated', value: 7, scope: COUNT_SCOPES.members }, { start: START, end: END })).toEqual(atLeastOne);
    expect(foldedInWindow(span, { quality: 'lowerBound', value: 5, scope: COUNT_SCOPES.members }, { start: START, end: END })).toEqual({ quality: 'lowerBound', value: 5, scope: COUNT_SCOPES.members });
    const { counterparts, named } = await countsOf([{ ...folded('a', span.first, span.last), memberCount: unknown }]);
    expect(counterparts).toEqual({ quality: 'exact', value: 1, scope: 'input' });
    expect(named).toEqual([elementRef('a')]);
  });

  it('adds nothing for a member count of exactly zero, whichever ends are inside', async () => {
    expect(foldedInWindow({ first: '2026-03-05T00:00:00Z', last: '2026-03-20T00:00:00Z' }, members(0), { start: START, end: END })).toBeUndefined();
    expect(foldedInWindow({ first: '2026-03-30T00:00:00Z', last: '2026-05-01T00:00:00Z' }, members(0), { start: START, end: END })).toBeUndefined();
    expect(foldedInWindow({ first: '2026-01-01T00:00:00Z', last: '2026-05-01T00:00:00Z' }, members(0), { start: START, end: END })).toBeUndefined();
  });

  it('reads a window with a start only as reaching every later time', async () => {
    expect(foldedInWindow({ first: '2026-04-01T00:00:00Z', last: '2030-01-01T00:00:00Z' }, members(3), { start: START })).toEqual(members(3));
    expect(foldedInWindow({ first: '2026-01-01T00:00:00Z', last: '2030-01-01T00:00:00Z' }, members(3), { start: START })).toEqual(atLeastOne);
    expect(foldedInWindow({ first: '2025-01-01T00:00:00Z', last: '2026-02-01T00:00:00Z' }, members(3), { start: START })).toBeUndefined();
    const { links } = await countsOf([folded('a', '2026-04-01T00:00:00Z', '2030-01-01T00:00:00Z', 3), folded('b', '2025-01-01T00:00:00Z', '2026-02-01T00:00:00Z', 2)], { windowStart: START });
    expect(links).toEqual(members(3));
  });

  it('reads an open side of the window as reaching every time on that side', async () => {
    expect(foldedInWindow({ first: '1990-01-01T00:00:00Z', last: '2000-01-01T00:00:00Z' }, members(3), { end: END })).toEqual(members(3));
    expect(foldedInWindow({ first: '1990-01-01T00:00:00Z', last: '2030-01-01T00:00:00Z' }, members(3), { end: END })).toEqual(atLeastOne);
    const { links } = await countsOf([folded('a', '1990-01-01T00:00:00Z', '2000-01-01T00:00:00Z', 3)], { windowEnd: END });
    expect(links).toEqual(members(3));
  });

  it('counts a span with no first or no last time as missing-time, adding nothing', async () => {
    const { result } = await countsOf([folded('a', START, undefined), folded('b', undefined, END)]);
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }]);
  });

  it('counts a folded edge with partial member data by its span, not by its listed members', async () => {
    const partial: ProjectionEdge = { ...folded('a', '2026-03-02T00:00:00Z', '2026-03-03T00:00:00Z', 5, 'partial'), members: [{ ref: { form: 'stored', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: 'Node', to: 'Node', stableId: 'm1' }, observedAt: '2026-03-02T00:00:00Z' }] };
    const { links } = await countsOf([partial]);
    expect(links).toEqual(members(5));
  });
});

describe('the runner keeps folded edges only for an algorithm that counts them by span', () => {
  const projection = buildProjection({ nodes: ['a', 'b', 't'].map((id) => node(id)), edges: [folded('a', START, END), storedEdge('one', 'b', 't', { observedAt: '2026-03-10T00:00:00Z', amount: { value: '10', unit: 'XAU' } })] });

  it('leaves a folded edge without member data out of rapid_movement, counted, as before', async () => {
    const result = await runner.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: { maxDelaySeconds: 60, ...WINDOW }, projection });
    expect(result.skipped).toContainEqual({ code: 'member-data-unavailable', count: { quality: 'exact', value: 1, scope: 'input' } });
    const only = await runner.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: { maxDelaySeconds: 60, ...WINDOW }, projection: buildProjection({ nodes: [node('a'), node('t')], edges: [folded('a', START, END)] }) });
    expect(only.completion).toEqual({ status: 'refused', code: 'member-data-unavailable' });
  });

  it('counts a kept folded edge as one edge against the edge limit', async () => {
    const three = [folded('a', START, END), folded('b', START, END), folded('c', START, END)];
    const result = await runner.run({ algorithm: 'fan_in_out_windowed', version: '1.1.0', settings: { minLinks: 1, ...WINDOW }, projection: buildProjection({ nodes: ['a', 'b', 'c', 't'].map((id) => node(id)), edges: three }), limits: { maxEdges: 2 } });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-edges' });
    const fits = await runner.run({ algorithm: 'fan_in_out_windowed', version: '1.1.0', settings: { minLinks: 1, ...WINDOW }, projection: buildProjection({ nodes: ['a', 'b', 'c', 't'].map((id) => node(id)), edges: three }), limits: { maxEdges: 3 } });
    expect(fits.completion).toEqual({ status: 'complete' });
  });
});

describe('fan_in_out names the counterparts it counts', () => {
  it('lists the certain counterparts in canonical order and leaves out one whose folded count is uncertain', async () => {
    const uncertain: ProjectionEdge = { ...folded('c', undefined, undefined), memberCount: unknown };
    const result = await runner.run({ algorithm: 'fan_in_out', version: '1.1.0', settings: { minLinks: 1, direction: 'in' }, projection: buildProjection({ nodes: ['a', 'b', 'c', 't'].map((id) => node(id)), edges: [storedEdge('2', 'b', 't'), storedEdge('1', 'a', 't'), storedEdge('3', 'b', 't'), uncertain] }) });
    expect(result.findings[0]?.payload['counterparts']).toEqual([elementRef('a'), elementRef('b')]);
    expect(result.findings[0]?.counts.find((entry) => entry.name === 'counterparts')?.count).toEqual({ quality: 'lowerBound', value: 2, scope: 'input' });
  });

  it('counts the counterparts exactly when an uncertain link reaches a counterpart a certain link already names', async () => {
    const uncertain: ProjectionEdge = { ...folded('a', undefined, undefined), memberCount: unknown };
    const result = await runner.run({ algorithm: 'fan_in_out', version: '1.1.0', settings: { minLinks: 1, direction: 'in' }, projection: buildProjection({ nodes: ['a', 'b', 't'].map((id) => node(id)), edges: [storedEdge('1', 'a', 't'), storedEdge('2', 'b', 't'), uncertain] }) });
    expect(result.findings[0]?.payload['counterparts']).toEqual([elementRef('a'), elementRef('b')]);
    expect(result.findings[0]?.counts.find((entry) => entry.name === 'counterparts')?.count).toEqual({ quality: 'exact', value: 2, scope: 'input' });
  });
});
