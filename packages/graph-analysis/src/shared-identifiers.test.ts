import { parseAnalysisResult, type AnalysisResult, type Projection, type ProjectionEdge, type ProjectionNode, type PropertyValue } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRequestError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult, type AnalysisRequest } from './runner.ts';
import { runAlgorithmContract } from './testing/contract.ts';
import { valueProjection } from './testing/contract-projections.ts';
import { buildProjection, elementRef, storedEdge, TEST_EDGE_TYPE, TEST_SOURCE } from './testing/projections.ts';
import { sharedIdentifiers } from './shared-identifiers.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const registry = createAlgorithmRegistry([sharedIdentifiers]);
const runner = createAnalysisRunner({ registry });
const frozen = createAnalysisRunner({ registry, clock: () => 0 });
const roles = { actorRole: 'actor', identifierRole: 'identifier' };
const text = (value: string, key = 'value'): PropertyValue => ({ key, state: 'present', dataClass: 'text', text: value });
const actor = (id: string): ProjectionNode => ({ ref: elementRef(id), role: 'actor', values: [] });
const identifier = (id: string, values: PropertyValue[] = []): ProjectionNode => ({ ref: elementRef(id), role: 'identifier', values });
const ask = (projection: Projection, settings: object = roles, extra: Partial<AnalysisRequest> = {}): AnalysisRequest => ({ algorithm: 'shared_identifiers', version: '1.0.0', settings, projection, ...extra });
const run = (projection: Projection, settings: object = roles, using = runner, extra: Partial<AnalysisRequest> = {}): Promise<AnalysisResult> => using.run(ask(projection, settings, extra));
const ids = (list: unknown): string[] => (Array.isArray(list) ? list.map((entry) => (typeof entry === 'object' && entry !== null && 'stableId' in entry ? String(entry.stableId) : '?')) : []);
const groups = (result: AnalysisResult) => result.findings.map((finding) => ({ basis: finding.payload['basis'], identifiers: ids(finding.payload['identifiers']), actors: ids(finding.payload['actors']), evidence: finding.evidence.map((ref) => ('stableId' in ref ? ref.stableId : '?')) }));
const refusal = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof AnalysisRequestError ? { code: error.code, path: error.path } : error;
  }
};
/** The stable IDs, in the projection's listing order, of the edges that join one of the actors to one of the identifier nodes. */
const edgesBetween = (projection: Projection, actors: readonly string[], identifiers: readonly string[]): string[] =>
  projection.edges
    .filter((edge) => (actors.includes(edge.from.stableId) && identifiers.includes(edge.to.stableId)) || (identifiers.includes(edge.from.stableId) && actors.includes(edge.to.stableId)))
    .map((edge) => ('stableId' in edge.ref ? edge.ref.stableId : '?'))
    .sort();
const unknownInput = { quality: 'unknown', scope: 'input' };

const nodeGroups = buildProjection({
  nodes: [...['a1', 'a2', 'a3', 'a4', 'a5'].map(actor), ...['i1', 'i2', 'i3', 'i4'].map((id) => identifier(id))],
  edges: [storedEdge('e1', 'a1', 'i1'), storedEdge('e2', 'a2', 'i1'), storedEdge('e3', 'a3', 'i2'), storedEdge('e4', 'a1', 'i3'), storedEdge('e5', 'a4', 'i4'), storedEdge('e6', 'a5', 'i4')],
});
const valueGroupsProjection = buildProjection({
  nodes: [...['a1', 'a2', 'a3', 'a4', 'a5'].map(actor), identifier('i1', [text('x')]), identifier('i2', [text('y')]), identifier('i3', [text('y')]), identifier('i4', [text('z')]), identifier('i5', [{ key: 'value', state: 'masked' }])],
  edges: [...nodeGroups.edges, storedEdge('e7', 'a5', 'i5')],
});

describe('groups by shared identifier node', () => {
  it('finds the generated node groups for each pinned seed, each citing its edges', async () => {
    for (const seed of [1, 42, 4294967295]) {
      const fixture = generate(seed, defaultCases).cases.find((found) => found.name === 'shared-identifiers');
      if (fixture === undefined) throw new Error('the generator has no shared-identifiers case');
      const result = await run(fixture.projection);
      expect(parseAnalysisResult(result).ok).toBe(true);
      expect(result.completion).toEqual({ status: 'complete' });
      const found = groups(result).filter((group) => group.basis === 'node');
      expect(found.map((group) => ({ identifiers: group.identifiers, actors: [...group.actors].sort() }))).toEqual((fixture.expected.sharedByNode ?? []).map((group) => ({ identifiers: [...group.identifier], actors: [...group.actors].sort() })));
      expect(found.map((group) => [...group.evidence].sort())).toEqual(found.map((group) => edgesBetween(fixture.projection, group.actors, group.identifiers)));
      for (const finding of result.findings) expect(finding.counts).toEqual([{ name: 'actors', count: { quality: 'exact', value: ids(finding.payload['actors']).length, scope: 'input' } }, { name: 'identifiers', count: { quality: 'exact', value: ids(finding.payload['identifiers']).length, scope: 'input' } }]);
    }
  });

  it('finds the groups of the named fixture in order, with their evidence', async () => {
    const result = await run(nodeGroups);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(groups(result)).toEqual([
      { basis: 'node', identifiers: ['i1'], actors: ['a1', 'a2'], evidence: ['e1', 'e2'] },
      { basis: 'node', identifiers: ['i4'], actors: ['a4', 'a5'], evidence: ['e5', 'e6'] },
    ]);
  });

  it('joins the same pair whichever way an edge is listed or directed, and ignores an edge from a node to itself', async () => {
    const edge = (id: string, from: string, to: string, direction: ProjectionEdge['direction']) => ({ ...storedEdge(id, from, to), direction });
    const projection = buildProjection({
      nodes: [actor('a1'), actor('a2'), actor('a3'), identifier('i1'), identifier('i2')],
      edges: [edge('e1', 'i1', 'a1', 'directed'), edge('e2', 'a2', 'i1', 'undirected'), edge('e3', 'i2', 'i2', 'directed'), edge('e4', 'a3', 'a3', 'directed'), edge('e5', 'a3', 'i2', 'directed')],
    });
    expect(groups(await run(projection))).toEqual([{ basis: 'node', identifiers: ['i1'], actors: ['a1', 'a2'], evidence: ['e1', 'e2'] }]);
  });

  it('gives the same bytes twice and with the nodes and edges listed in reverse', async () => {
    const first = serializeAnalysisResult(await run(valueGroupsProjection, { ...roles, valueKey: 'value' }));
    expect(serializeAnalysisResult(await run(valueGroupsProjection, { ...roles, valueKey: 'value' }))).toBe(first);
    const reversed = { ...valueGroupsProjection, nodes: [...valueGroupsProjection.nodes].reverse(), edges: [...valueGroupsProjection.edges].reverse() };
    expect(serializeAnalysisResult(await run(reversed, { ...roles, valueKey: 'value' }))).toBe(first);
  });

  it('makes no group from a node that holds neither role', async () => {
    const other: ProjectionNode = { ref: elementRef('x1'), role: 'relay', values: [] };
    const projection = buildProjection({ nodes: [actor('a1'), actor('a2'), other], edges: [storedEdge('e1', 'a1', 'x1'), storedEdge('e2', 'a2', 'x1')] });
    expect((await run(projection)).findings).toEqual([]);
    const bare = buildProjection({ nodes: [actor('a1'), actor('a2'), { ref: elementRef('x2'), values: [] }], edges: [storedEdge('e1', 'a1', 'x2'), storedEdge('e2', 'a2', 'x2')] });
    expect((await run(bare)).findings).toEqual([]);
  });

  it('lets a node hold both roles when the two settings are equal', async () => {
    const both = (id: string): ProjectionNode => ({ ref: elementRef(id), role: 'any', values: [] });
    const projection = buildProjection({ nodes: ['p', 'q', 'r'].map(both), edges: [storedEdge('e1', 'p', 'q'), storedEdge('e2', 'p', 'r')] });
    const result = await run(projection, { actorRole: 'any', identifierRole: 'any' });
    expect(groups(result)).toEqual([{ basis: 'node', identifiers: ['p'], actors: ['q', 'r'], evidence: ['e1', 'e2'] }]);
  });
});

describe('groups by shared value, never from masked values', () => {
  it('finds the generated value groups for each pinned seed and leaves the node groups unchanged', async () => {
    for (const seed of [1, 42, 4294967295]) {
      const fixture = generate(seed, defaultCases).cases.find((found) => found.name === 'shared-identifiers');
      if (fixture === undefined) throw new Error('the generator has no shared-identifiers case');
      const withValue = await run(fixture.projection, { ...roles, valueKey: 'value' });
      expect(withValue.completion).toEqual({ status: 'complete' });
      const byValue = withValue.findings.filter((finding) => finding.payload['basis'] === 'value');
      expect(byValue.map((finding) => ({ value: finding.payload['value'], identifiers: ids(finding.payload['identifiers']), actors: ids(finding.payload['actors']).sort() }))).toEqual((fixture.expected.sharedByValue ?? []).map((group) => ({ value: group.value, identifiers: [...group.identifier], actors: [...group.actors].sort() })));
      expect(byValue.map((finding) => finding.evidence.map((ref) => ('stableId' in ref ? ref.stableId : '?')).sort())).toEqual(byValue.map((finding) => edgesBetween(fixture.projection, ids(finding.payload['actors']), ids(finding.payload['identifiers']))));
      const without = await run(fixture.projection);
      expect(withValue.findings.filter((finding) => finding.payload['basis'] === 'node')).toEqual(without.findings);
    }
  });

  it('never groups a masked or an unavailable value, and counts each skipped node exactly', async () => {
    const hidden = (state: 'masked' | 'unavailable'): PropertyValue => ({ key: 'value', state });
    const projection = buildProjection({
      nodes: [actor('a1'), actor('a2'), actor('a3'), actor('a4'), identifier('m1', [hidden('masked')]), identifier('m2', [hidden('masked')]), identifier('u1', [hidden('unavailable')]), identifier('u2', [hidden('unavailable')])],
      edges: [storedEdge('e1', 'a1', 'm1'), storedEdge('e2', 'a2', 'm2'), storedEdge('e3', 'a3', 'u1'), storedEdge('e4', 'a4', 'u2')],
    });
    const result = await run(projection, { ...roles, valueKey: 'value' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual(expect.arrayContaining([{ code: 'masked-value', count: { quality: 'exact', value: 2, scope: 'input' } }, { code: 'unavailable-value', count: { quality: 'exact', value: 2, scope: 'input' } }]));
  });

  it('never groups texts cut to a limit with the same start, and counts each as unavailable', async () => {
    const cut = (value: string, limit: number): PropertyValue => ({ key: 'value', state: 'present', dataClass: 'text', text: value, truncated: { limit } });
    const projection = buildProjection({
      nodes: [actor('a1'), actor('a2'), actor('a3'), identifier('c1', [cut('ab', 2)]), identifier('c2', [cut('ab', 2)]), identifier('c3', [cut('ab', 4)])],
      edges: [storedEdge('e1', 'a1', 'c1'), storedEdge('e2', 'a2', 'c2'), storedEdge('e3', 'a3', 'c3')],
    });
    const result = await run(projection, { ...roles, valueKey: 'value' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'unavailable-value', count: { quality: 'exact', value: 3, scope: 'input' } }]);
  });

  it('never groups a text cut to a limit with a whole text of the same start, and still groups the whole texts', async () => {
    const cut: PropertyValue = { key: 'value', state: 'present', dataClass: 'text', text: 'ab', truncated: { limit: 2 } };
    const projection = buildProjection({
      nodes: [actor('a1'), actor('a2'), actor('a3'), identifier('c1', [cut]), identifier('w1', [text('ab')]), identifier('w2', [text('ab')])],
      edges: [storedEdge('e1', 'a1', 'c1'), storedEdge('e2', 'a2', 'w1'), storedEdge('e3', 'a3', 'w2')],
    });
    const result = await run(projection, { ...roles, valueKey: 'value' });
    expect(groups(result)).toEqual([{ basis: 'value', identifiers: ['w1', 'w2'], actors: ['a2', 'a3'], evidence: ['e2', 'e3'] }]);
    expect(result.skipped).toEqual([{ code: 'unavailable-value', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('never groups values left out over a limit, and counts each as unavailable', async () => {
    const leftOut: PropertyValue = { key: 'value', state: 'unavailable', truncated: { limit: 2 } };
    const projection = buildProjection({
      nodes: [actor('a1'), actor('a2'), identifier('l1', [leftOut]), identifier('l2', [leftOut])],
      edges: [storedEdge('e1', 'a1', 'l1'), storedEdge('e2', 'a2', 'l2')],
    });
    const result = await run(projection, { ...roles, valueKey: 'value' });
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'unavailable-value', count: { quality: 'exact', value: 2, scope: 'input' } }]);
  });

  it('does not group a text value with a number of the same text', async () => {
    const number: PropertyValue = { key: 'value', state: 'present', dataClass: 'number', text: '7' };
    const projection = buildProjection({ nodes: [actor('a1'), actor('a2'), identifier('i1', [text('7')]), identifier('i2', [number])], edges: [storedEdge('e1', 'a1', 'i1'), storedEdge('e2', 'a2', 'i2')] });
    expect((await run(projection, { ...roles, valueKey: 'value' })).findings).toEqual([]);
  });

  it('makes no value group from nodes linked to one actor, and none from a node nobody links to', async () => {
    const single = buildProjection({ nodes: [actor('a1'), identifier('i1', [text('x')]), identifier('i2', [text('x')])], edges: [storedEdge('e1', 'a1', 'i1'), storedEdge('e2', 'a1', 'i2')] });
    expect((await run(single, { ...roles, valueKey: 'value' })).findings).toEqual([]);
    const idle = buildProjection({ nodes: [actor('a1'), actor('a2'), identifier('i1', [text('x')]), identifier('i2', [text('x')])], edges: [storedEdge('e1', 'a1', 'i1'), storedEdge('e2', 'a2', 'i1')] });
    expect(groups(await run(idle, { ...roles, valueKey: 'value' }))).toEqual([{ basis: 'node', identifiers: ['i1'], actors: ['a1', 'a2'], evidence: ['e1', 'e2'] }]);
  });

  it('lists only the identifier nodes joined to an actor in a value group', async () => {
    const projection = buildProjection({ nodes: [actor('a1'), actor('a2'), identifier('i1', [text('x')]), identifier('i2', [text('x')]), identifier('i3', [text('x')])], edges: [storedEdge('e1', 'a1', 'i1'), storedEdge('e2', 'a2', 'i2')] });
    expect(groups(await run(projection, { ...roles, valueKey: 'value' }))).toEqual([{ basis: 'value', identifiers: ['i1', 'i2'], actors: ['a1', 'a2'], evidence: ['e1', 'e2'] }]);
  });

  it('reads no value and reports no value skip without a value key', async () => {
    const result = await run(valueGroupsProjection);
    expect(result.findings.every((finding) => finding.payload['basis'] === 'node')).toBe(true);
    expect(result.skipped).toEqual([]);
  });

  it('lists the identifier nodes and actors of a value group with the evidence of every edge between them', async () => {
    const result = await run(valueGroupsProjection, { ...roles, valueKey: 'value' });
    expect(groups(result).at(-1)).toEqual({ basis: 'value', identifiers: ['i2', 'i3'], actors: ['a1', 'a3'], evidence: ['e3', 'e4'] });
    expect(result.findings.at(-1)?.payload['value']).toBe('y');
  });
});

describe('equal roles', () => {
  it('cites an edge once when it joins two identifier nodes of the same value group', async () => {
    const both = (id: string): ProjectionNode => ({ ref: elementRef(id), role: 'any', values: [text('x')] });
    const projection = buildProjection({ nodes: [both('p'), both('q')], edges: [storedEdge('e1', 'p', 'q')] });
    const result = await run(projection, { actorRole: 'any', identifierRole: 'any', valueKey: 'value' });
    expect(groups(result).filter((group) => group.basis === 'value')).toEqual([{ basis: 'value', identifiers: ['p', 'q'], actors: ['p', 'q'], evidence: ['e1'] }]);
  });
});

describe('steps, partial results and settings', () => {
  it('refuses malformed settings before the algorithm runs', async () => {
    const bad: object[] = [{ identifierRole: 'identifier' }, { actorRole: 'actor' }, { actorRole: '', identifierRole: 'identifier' }, { ...roles, valueKey: '' }, { ...roles, query: 'x' }];
    for (const settings of bad) expect(await refusal(run(nodeGroups, settings))).toMatchObject({ code: 'invalid-settings' });
  });

  it('counts steps exactly on the named fixture: the edges, then each identifier node examined and each group emitted', async () => {
    const budget = (maxSteps: number, using = frozen) => run(nodeGroups, roles, using, { limits: { maxSteps } });
    const refused = await budget(6);
    expect(refused.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(refused.findings).toEqual([]);
    for (const maxSteps of [8, 11]) {
      const partial = await budget(maxSteps);
      expect(partial.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: unknownInput }] });
      expect(groups(partial)).toEqual([{ basis: 'node', identifiers: ['i1'], actors: ['a1', 'a2'], evidence: ['e1', 'e2'] }]);
      expect(parseAnalysisResult(partial).ok).toBe(true);
      expect(serializeAnalysisResult(partial)).toBe(serializeAnalysisResult(await budget(maxSteps)));
    }
    expect((await budget(12)).completion).toEqual({ status: 'complete' });
    expect((await budget(12)).findings).toHaveLength(2);
    const reversed = { ...nodeGroups, nodes: [...nodeGroups.nodes].reverse(), edges: [...nodeGroups.edges].reverse() };
    expect(serializeAnalysisResult(await run(reversed, roles, frozen, { limits: { maxSteps: 8 } }))).toBe(serializeAnalysisResult(await budget(8)));
  });

  it('refuses a stop inside the edge pass', async () => {
    const result = await run(nodeGroups, roles, frozen, { limits: { maxSteps: 3 } });
    expect(result.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(result.findings).toEqual([]);
  });

  it('reads every value before any group, so a partial result carries the whole skipped ledger', async () => {
    const settings = { ...roles, valueKey: 'value' };
    const budget = (maxSteps: number) => run(valueGroupsProjection, settings, frozen, { limits: { maxSteps } });
    const refused = await budget(10);
    expect(refused.completion).toEqual({ status: 'refused', code: 'limit-steps' });
    expect(refused.findings).toEqual([]);
    const masked = { code: 'masked-value', count: { quality: 'exact', value: 1, scope: 'input' } };
    const partial = await budget(19);
    expect(partial.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: unknownInput }] });
    expect(groups(partial).map((group) => [group.basis, group.identifiers])).toEqual([['node', ['i1']], ['node', ['i4']]]);
    expect(partial.skipped).toEqual([masked]);
    const complete = await budget(20);
    expect(complete.completion).toEqual({ status: 'complete' });
    expect(complete.findings).toHaveLength(3);
    expect(complete.skipped).toEqual([masked]);
  });

  it('refuses with cancelled after work has begun when the signal aborts', async () => {
    const controller = new AbortController();
    const result = await run(nodeGroups, roles, runner, { signal: controller.signal, onProgress: ({ steps }) => { if (steps >= 2) controller.abort(); } });
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
  });

  it('refuses with deadline after work has begun when the injected clock passes it', async () => {
    let now = 0;
    const timed = createAnalysisRunner({ registry, clock: () => now });
    const result = await run(nodeGroups, roles, timed, { onProgress: ({ steps }) => { if (steps >= 2) now = 60_000; } });
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
  });

  it('cites a folded edge as its aggregate once, and counts an incomplete link as skipped without using it', async () => {
    const aggregate: ProjectionEdge = {
      ref: { form: 'aggregate', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: elementRef('a2'), to: elementRef('i1') },
      from: elementRef('a2'),
      to: elementRef('i1'),
      direction: 'directed',
      memberCount: { quality: 'exact', value: 5, scope: 'members' },
      memberData: 'none',
    };
    const projection = buildProjection({ nodes: [actor('a1'), actor('a2'), identifier('i1')], edges: [storedEdge('e1', 'a1', 'i1'), aggregate], incompleteLinks: [{ intermediary: elementRef('t'), reasons: ['leg-missing'] }] });
    const result = await run(projection);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.evidence).toEqual([aggregate.ref, projection.edges[0]?.ref]);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('yields while writing the lists of a large group, one checkpoint per 64 entries', async () => {
    const actors = Array.from({ length: 1500 }, (_, index) => `a${String(index).padStart(4, '0')}`);
    const projection = buildProjection({ nodes: [...actors.map(actor), identifier('i1')], edges: actors.map((id, index) => storedEdge(`e${String(index).padStart(4, '0')}`, id, 'i1')) });
    const calls: number[] = [];
    const result = await run(projection, roles, runner, { limits: { deadlineMs: 20_000 }, onProgress: ({ steps }) => calls.push(steps) });
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toHaveLength(1);
    expect(ids(result.findings[0]?.payload['actors'])).toHaveLength(1500);
    expect(result.findings[0]?.evidence).toHaveLength(1500);
    const last = Math.max(...calls);
    expect(calls.length - calls.indexOf(last) - 1).toBeGreaterThanOrEqual(46);
  });
});

describe('the contract suite', () => {
  it('passes on the shipped projections', async () => {
    await runAlgorithmContract({ algorithm: sharedIdentifiers, settings: { actorRole: 'other-role', identifierRole: 'actor', valueKey: 'value' }, valueKey: 'value' });
  });

  it('reports a subject declaration that does not match what the algorithm does', async () => {
    const settings = { actorRole: 'other-role', identifierRole: 'actor', valueKey: 'value' };
    await expect(runAlgorithmContract({ algorithm: sharedIdentifiers, settings, valueKey: 'value', usesPathLength: true })).rejects.toMatchObject({ assertion: 'subject-declaration' });
    await expect(runAlgorithmContract({ algorithm: sharedIdentifiers, settings, valueKey: 'value', usesCycles: true })).rejects.toMatchObject({ assertion: 'subject-declaration' });
  });

  it('skips a masked value on the shipped value projection and groups none of the pairs', async () => {
    const projection = valueProjection('value');
    const result = await run(projection, { actorRole: 'other-role', identifierRole: 'actor', valueKey: 'value' });
    expect(result.findings).toEqual([]);
    expect(result.skipped.map((skip) => skip.code).sort()).toEqual(['masked-value', 'unavailable-value']);
  });
});
