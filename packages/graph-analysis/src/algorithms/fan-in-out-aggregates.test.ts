import { COUNT_SCOPES, MAX_COUNT_VALUE, type CountLabel, type ElementRef, type ProjectionEdge } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner } from '../runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_SOURCE } from '../testing/projections.ts';
import { fanInOut } from './fan-in-out.ts';
import { foldedAnswers, foldedFanCase } from '../testing/fan-in-out-cases.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([fanInOut]) });
const run = (projection: ReturnType<typeof buildProjection>, settings: object) => runner.run({ algorithm: 'fan_in_out', version: '1.0.0', settings, projection });
const exact = (value: number): CountLabel => ({ quality: 'exact', value, scope: COUNT_SCOPES.members });
const lower = (value: number): CountLabel => ({ quality: 'lowerBound', value, scope: COUNT_SCOPES.members });
const estimate = (value: number, observedAt?: string): CountLabel => ({ quality: 'estimated', value, scope: COUNT_SCOPES.members, ...(observedAt === undefined ? {} : { observedAt }) });
const unknown: CountLabel = { quality: 'unknown', scope: COUNT_SCOPES.members };

/** A folded edge with no member data; `kind` keeps two folded edges between the same nodes apart. */
const folded = (kind: string, from: string, to: string, memberCount: CountLabel): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: kind, from: elementRef(from), to: elementRef(to) },
  from: elementRef(from),
  to: elementRef(to),
  direction: 'directed',
  memberCount,
  memberData: 'none',
});
const names = (count: number, prefix = 's') => Array.from({ length: count }, (_, index) => `${prefix}${index}`);
const nodesOf = (...groups: readonly string[][]) => groups.flat().map((name) => node(name));
const link = (result: Awaited<ReturnType<typeof run>>, direction: 'in' | 'out' = 'in') => {
  const finding = result.findings.find((candidate) => candidate.payload['direction'] === direction);
  return finding === undefined ? undefined : { status: finding.payload['status'], links: finding.counts.find((entry) => entry.name === 'links')?.count, counterparts: finding.counts.find((entry) => entry.name === 'counterparts')?.count, evidence: finding.evidence };
};
const cite = (edge: ProjectionEdge) => edge.ref;

describe('fan_in_out on folded edges', () => {
  it('counts an exact folded edge as its member count on both ends, once as a counterpart, and cites the aggregate', async () => {
    const edge = folded('k', 'a', 't', exact(5));
    const projection = buildProjection({ nodes: nodesOf(['a', 't']), edges: [edge] });
    const incoming = link(await run(projection, { minLinks: 5 }), 'in');
    expect(incoming).toEqual({ status: 'fan', links: exact(5), counterparts: { quality: 'exact', value: 1, scope: 'input' }, evidence: [cite(edge)] });
    expect(link(await run(projection, { minLinks: 5 }), 'out')?.links).toEqual(exact(5));
  });

  it('ignores an aggregate with exact count 0: not cited, and its other end is not a counterpart', async () => {
    const edges = [folded('z', 'a', 't', exact(0)), ...names(2).map((name) => storedEdge(`e-${name}`, name, 't'))];
    const result = await run(buildProjection({ nodes: nodesOf(['a', 't'], names(2)), edges }), { minLinks: 1, direction: 'in' });
    const found = link(result);
    expect(found?.links).toEqual(exact(2));
    expect(found?.counterparts).toEqual({ quality: 'exact', value: 2, scope: 'input' });
    expect(found?.evidence).toHaveLength(2);
  });

  it('adds lower-bound parts to exact ones as a lower bound, and an estimate to exact parts as an estimate with the latest time', async () => {
    const t = 't';
    const lowerBound = await run(buildProjection({ nodes: nodesOf(['a', 'b', t]), edges: [folded('k1', 'a', t, exact(2)), folded('k2', 'b', t, lower(3))] }), { minLinks: 1, direction: 'in' });
    expect(link(lowerBound)?.links).toEqual(lower(5));
    const estimated = await run(buildProjection({ nodes: nodesOf(['a', 'b', 'c', t]), edges: [folded('k1', 'a', t, exact(2)), folded('k2', 'b', t, estimate(3, '2026-01-01T00:00:00Z')), folded('k3', 'c', t, estimate(4, '2026-02-01T00:00:00Z'))] }), { minLinks: 1, direction: 'in' });
    expect(link(estimated)?.links).toEqual(estimate(9, '2026-02-01T00:00:00Z'));
  });

  it('falls back to the lower bound of the exact and lower-bound parts when the sum is unknown', async () => {
    const mixed = await run(buildProjection({ nodes: nodesOf(['a', 'b', 'c', 't']), edges: [folded('k1', 'a', 't', exact(2)), folded('k2', 'b', 't', lower(3)), folded('k3', 'c', 't', estimate(10))] }), { minLinks: 5, direction: 'in' });
    expect(link(mixed)).toMatchObject({ status: 'fan', links: lower(5) });
    const withUnknown = await run(buildProjection({ nodes: nodesOf(['a', 'b', 't']), edges: [folded('k1', 'a', 't', exact(2)), folded('k2', 'b', 't', unknown)] }), { minLinks: 3, direction: 'in' });
    expect(link(withUnknown)).toMatchObject({ status: 'undetermined', links: lower(2) });
    expect(link(withUnknown)?.evidence).toHaveLength(2);
  });

  it('keeps a proven hit whose exact sum passes the largest whole count, with the capped lower bound', async () => {
    const result = await run(buildProjection({ nodes: nodesOf(['a', 'b', 't']), edges: [folded('k1', 'a', 't', exact(MAX_COUNT_VALUE)), folded('k2', 'b', 't', exact(5))] }), { minLinks: MAX_COUNT_VALUE, direction: 'in' });
    expect(link(result)).toMatchObject({ status: 'fan', links: lower(MAX_COUNT_VALUE) });
  });

  it('gives a fan for an estimated label at the threshold, undetermined for a lower bound below it, nothing for an exact or estimated shortfall, and never a fan for an unknown count alone', async () => {
    const at = (count: CountLabel, minLinks: number) => run(buildProjection({ nodes: nodesOf(['a', 't']), edges: [folded('k', 'a', 't', count)] }), { minLinks, direction: 'in' });
    expect(link(await at(estimate(4), 4))).toMatchObject({ status: 'fan', links: estimate(4) });
    expect(link(await at(lower(2), 4))).toMatchObject({ status: 'undetermined', links: lower(2) });
    expect(link(await at(exact(2), 4))).toBeUndefined();
    expect(link(await at(estimate(2), 4))).toBeUndefined();
    expect(link(await at(unknown, 1))).toMatchObject({ status: 'undetermined', links: lower(0) });
  });

  it('keeps the lower bound of the exact and lower-bound parts when the batch boundary splits them from an estimate and an unknown part', async () => {
    const batch = 1_024;
    const exactParts = names(batch - 1, 'e').map((name) => storedEdge(`s-${name}`, name, 't'));
    const edges = [...exactParts, folded('k1', 'x1', 't', estimate(5)), folded('k2', 'x2', 't', unknown), folded('k3', 'x3', 't', lower(7))];
    const result = await run(buildProjection({ nodes: nodesOf(names(batch - 1, 'e'), ['x1', 'x2', 'x3', 't']), edges }), { minLinks: 2_000, direction: 'in' });
    expect(link(result)).toMatchObject({ status: 'undetermined', links: lower(batch - 1 + 7) });
    expect(link(result)?.evidence).toHaveLength(batch + 2);
  });

  it('counts a positive estimate at a new endpoint as a possible counterpart and at a certain endpoint as none', async () => {
    const certain = storedEdge('c', 'a', 't');
    const atNew = await run(buildProjection({ nodes: nodesOf(['a', 'b', 't']), edges: [certain, folded('k', 'b', 't', estimate(2))] }), { minLinks: 1, direction: 'in' });
    expect(link(atNew)?.counterparts).toEqual({ quality: 'lowerBound', value: 1, scope: 'input' });
    const atKnown = await run(buildProjection({ nodes: nodesOf(['a', 't']), edges: [certain, folded('k', 'a', 't', estimate(2))] }), { minLinks: 1, direction: 'in' });
    expect(link(atKnown)?.counterparts).toEqual({ quality: 'exact', value: 1, scope: 'input' });
    const lowerZero = await run(buildProjection({ nodes: nodesOf(['a', 'b', 't']), edges: [certain, folded('k', 'b', 't', lower(0))] }), { minLinks: 1, direction: 'in' });
    expect(link(lowerZero)?.counterparts).toEqual({ quality: 'lowerBound', value: 1, scope: 'input' });
  });

  it('reports incomplete links only as a skip, never as an edge or evidence', async () => {
    const intermediary: ElementRef = elementRef('t-x');
    const projection = { ...buildProjection({ nodes: nodesOf(['a', 't']), edges: [storedEdge('c', 'a', 't')] }), incompleteLinks: [{ intermediary, reasons: ['leg-missing' as const] }] };
    const result = await run(projection, { minLinks: 1, direction: 'in' });
    expect(link(result)?.evidence).toHaveLength(1);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('counts a link through two legs once and cites its via reference', async () => {
    const leg = (stableId: string, from: string, to: string) => ({ form: 'stored' as const, sourceId: TEST_SOURCE, type: 'leg', from, to, stableId });
    const via: ProjectionEdge = { ref: { form: 'via', sourceId: TEST_SOURCE, intermediary: elementRef('t-v'), firstLeg: leg('v-in', 'node-kind', 'node-kind'), secondLeg: leg('v-out', 'node-kind', 'node-kind') }, from: elementRef('a'), to: elementRef('t'), direction: 'directed' };
    const result = await run(buildProjection({ nodes: nodesOf(['a', 't']), edges: [via] }), { minLinks: 1, direction: 'in' });
    expect(link(result)).toMatchObject({ status: 'fan', links: exact(1), evidence: [via.ref] });
  });

  it.each([1, 42, 4294967295])('finds the planted hub of a generated folded case with seed %i: statuses, labels, counterparts, cited references and the skipped count', async (seed) => {
    const projection = generate(seed, [...defaultCases, foldedFanCase]).cases.find((fixture) => fixture.name === 'fan-folded-hub')?.projection;
    if (projection === undefined) throw new Error('the case is missing');
    const hub = projection.nodes[0]?.ref.stableId ?? '';
    const answer = foldedAnswers.get(hub);
    if (answer === undefined) throw new Error('no answer for the hub');
    const result = await run(projection, { minLinks: 1, direction: 'in' });
    const found = link(result);
    expect(result.findings).toHaveLength(1);
    expect(found).toMatchObject({ status: 'fan', links: lower(answer.exactTotal + answer.lowerTotal + answer.viaLinks), counterparts: { quality: 'lowerBound', value: 2 + answer.viaLinks, scope: 'input' } });
    const order = (refs: readonly unknown[]) => refs.map((ref) => JSON.stringify(ref)).sort();
    expect(order(found?.evidence ?? [])).toEqual(order(answer.cited));
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: answer.incomplete, scope: 'input' } }]);
    expect(result.input).toEqual({ scope: 'input', retrieved: { quality: 'unknown', scope: 'input' }, notRetrieved: projection.coverage.notRetrieved, uncounted: projection.coverage.uncounted });
  });
});
