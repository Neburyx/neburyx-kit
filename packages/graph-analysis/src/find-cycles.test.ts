import type { Coverage, JsonObject, Projection, ProjectionEdge } from '@neburyx-kit/contracts';
import { generate, type CaseBuilder, type Expected } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { AlgorithmContext } from './algorithm.ts';
import { AnalysisRequestError } from './errors.ts';
import { findCycles } from './find-cycles.ts';
import { DEFAULT_LIMITS } from './limits.ts';
import { prepareInput } from './prepare.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { plantCycles, type PlantedCycle } from './testing/cycle-scenarios.ts';
import { buildProjection, elementRef, node, storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([findCycles]) });
const find = (projection: Projection, settings: Record<string, unknown> = {}, limits: Record<string, number> = {}) =>
  runner.run({ algorithm: 'find_cycles', version: '1.0.0', settings, projection, limits });

const SEEDS = [1, 42, 4294967295];
type CycleExpected = Expected & { readonly cycles: readonly PlantedCycle[] };
/** The planting as a case of the fixture generator, so a seed gives the same scenario; the answer sits beside the generator's own fields. */
const cyclesCase = (): CaseBuilder => ({
  name: 'cycles',
  build(rng) {
    const { projection, cycles } = plantCycles(rng, false);
    const expected: CycleExpected = { coverage: projection.coverage, cycles };
    return { summary: 'Planted cycles among edges that close none', projection, expected };
  },
});
const isCycleExpected = (value: Expected): value is CycleExpected => 'cycles' in value && Array.isArray(value.cycles);
const planted = (seed: number, build: CaseBuilder) => {
  const found = generate(seed, [build]).cases[0];
  if (found === undefined || !isCycleExpected(found.expected)) throw new Error('no planted case');
  return { projection: found.projection, expected: found.expected };
};
const scenario = (seed: number) => planted(seed, cyclesCase());
const walksOf = (cycles: readonly PlantedCycle[]) => cycles.map((cycle) => ({ length: cycle.length, nodes: cycle.nodes, edges: cycle.edges }));
const walked = (payload: Record<string, unknown>) => ({
  length: payload['length'],
  nodes: (payload['nodes'] as { stableId: string }[]).map((ref) => ref.stableId),
  edges: (payload['edges'] as { stableId: string }[]).map((ref) => ref.stableId),
});

describe('directed cycles up to a length', () => {
  it.each(SEEDS)('finds exactly the planted cycles, each once, citing its edges in walk order (seed %i)', async (seed) => {
    const { projection, expected } = scenario(seed);
    const result = await find(projection);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings.map((finding) => walked(finding.payload))).toEqual(walksOf(expected.cycles));
    result.findings.forEach((finding, at) => {
      expect(finding.evidence.map((ref) => ('stableId' in ref ? ref.stableId : ''))).toEqual(expected.cycles[at]?.edges);
      expect(finding.counts).toEqual([{ name: 'length', count: { quality: 'exact', value: expected.cycles[at]?.length, scope: 'input' } }]);
    });
  });

  it.each(SEEDS)('leaves out a cycle longer than maxLength without calling that a limit (seed %i)', async (seed) => {
    const { projection, expected } = scenario(seed);
    const result = await find(projection, { maxLength: 3 });
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings.map((finding) => walked(finding.payload))).toEqual(walksOf(expected.cycles.filter((cycle) => cycle.length <= 3)));
  });

  it('gives the same bytes whatever order the projection is listed in, and for the same request twice', async () => {
    const { projection } = scenario(42);
    const shuffled: Projection = { ...projection, nodes: [...projection.nodes].reverse(), edges: [...projection.edges].reverse() };
    const first = serializeAnalysisResult(await find(projection));
    expect(serializeAnalysisResult(await find(shuffled))).toBe(first);
    expect(serializeAnalysisResult(await find(projection))).toBe(first);
  });

  it('finds nothing in an undirected tree, where no edge may be used twice', async () => {
    const tree = buildProjection({ nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b', { direction: 'undirected' }), storedEdge('e2', 'b', 'c', { direction: 'undirected' }), storedEdge('e3', 'b', 'd', { direction: 'undirected' })] });
    const result = await find(tree);
    expect(result.findings).toEqual([]);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it('finds nothing in a tree or an acyclic graph', async () => {
    const tree = buildProjection({ nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'a', 'c'), storedEdge('e3', 'c', 'd'), storedEdge('e4', 'b', 'd')] });
    const result = await find(tree);
    expect(result.findings).toEqual([]);
    expect(result.completion).toEqual({ status: 'complete' });
  });

  it('is unchanged by masked and unavailable values, and counts no value skip, since it reads no value', async () => {
    const plain = buildProjection({ nodes: ['a', 'b', 'c'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a')] });
    const withValues = buildProjection({ nodes: ['a', 'b', 'c'].map((id, at) => node(id, [{ key: `k${at}`, state: at === 1 ? ('unavailable' as const) : ('masked' as const) }])),
      edges: plain.edges.map((edge, at) => ({ ...edge, values: [{ key: `p${at}`, state: at === 1 ? ('masked' as const) : ('unavailable' as const) }] })),
    });
    const left = await find(plain);
    const right = await find(withValues);
    expect(right.findings).toEqual(left.findings);
    expect(left.findings).toHaveLength(1);
    expect(right.skipped.filter((skip) => skip.code === 'masked-value' || skip.code === 'unavailable-value')).toEqual([]);
  });

  it('refuses settings it does not accept before the algorithm is called', async () => {
    const spy = vi.fn(findCycles.run);
    const guarded = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...findCycles, run: spy }]) });
    const projection = buildProjection({ nodes: [node('a')] });
    for (const settings of [{ maxLength: 0 }, { maxLength: 1.5 }, { maxLength: '3' }, { extra: true }, { increasingTime: 'yes' }]) {
      const error = await guarded.run({ algorithm: 'find_cycles', version: '1.0.0', settings, projection }).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(AnalysisRequestError);
      expect((error as AnalysisRequestError).code).toBe('invalid-settings');
    }
    expect(spy).not.toHaveBeenCalled();
  });
});

const aggregateEdge = (from: string, to: string, times: { observedFirst?: string; observedLast?: string } = {}): ProjectionEdge => ({
  ref: { form: 'aggregate', sourceId: 'analysis-source', type: 'link-kind', from: elementRef(from), to: elementRef(to) },
  ...times,
  from: elementRef(from),
  to: elementRef(to),
  direction: 'directed',
  memberCount: { quality: 'lowerBound', value: 4, scope: 'members' },
  memberData: 'none',
});
const viaEdge = (from: string, to: string): ProjectionEdge => ({
  ref: {
    form: 'via',
    sourceId: 'analysis-source',
    intermediary: elementRef(`t-${from}${to}`),
    firstLeg: { form: 'stored', sourceId: 'analysis-source', type: 'leg-in', from: 'node-kind', to: 'node-kind', stableId: `${from}-in` },
    secondLeg: { form: 'stored', sourceId: 'analysis-source', type: 'leg-out', from: 'node-kind', to: 'node-kind', stableId: `${from}-out` },
  },
  from: elementRef(from),
  to: elementRef(to),
  direction: 'directed',
});

describe('cycles through folded edges, links and incomplete links', () => {
  const nodes = ['a', 'b', 'c', 'd'].map((id) => node(id));

  it('cites the aggregate reference, leaves the input unchanged and keeps the coverage labels', async () => {
    const edges = [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), aggregateEdge('c', 'a')];
    const coverage: Coverage = { scope: 'input', retrieved: { quality: 'lowerBound', value: 6, scope: 'input' }, notRetrieved: { quality: 'exact', value: 2, scope: 'not-retrieved' }, uncounted: 1 };
    const projection = buildProjection({ nodes, edges, coverage });
    const before = JSON.stringify(projection);
    const result = await find(projection);
    expect(JSON.stringify(projection)).toBe(before);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.evidence[2]).toEqual(edges[2]?.ref);
    expect(result.input).toEqual(expect.objectContaining(coverage));
  });

  it('cites one via reference holding the intermediary and both legs for a complete link', async () => {
    const edges = [storedEdge('e1', 'a', 'b'), viaEdge('b', 'a')];
    const result = await find(buildProjection({ nodes, edges }));
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.evidence).toHaveLength(2);
    expect(result.findings[0]?.evidence[1]).toEqual(edges[1]?.ref);
  });

  it('uses no incomplete link and leaves the runner count of it alone', async () => {
    const projection = buildProjection({ nodes, edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c')], incompleteLinks: [{ intermediary: elementRef('t-x'), reasons: ['leg-missing'] }] });
    const result = await find(projection);
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([{ code: 'incomplete-link', count: { quality: 'exact', value: 1, scope: 'input' } }]);
  });

  it('holds no property whose value is undefined in a payload, including the supporting list of a derived reference', async () => {
    const derived = (from: string, to: string, supporting: unknown): ProjectionEdge =>
      ({ ref: { form: 'derived', sourceId: 'analysis-source', ruleId: 'rule', ruleVersion: 1, from: elementRef(from), to: elementRef(to), supporting }, from: elementRef(from), to: elementRef(to), direction: 'directed' }) as ProjectionEdge;
    const edges = [derived('a', 'b', undefined), storedEdge('e2', 'b', 'a')];
    const result = await find(buildProjection({ nodes, edges }));
    expect(result.findings).toHaveLength(1);
    const payload = result.findings[0]?.payload;
    expect(JSON.parse(JSON.stringify(payload))).toStrictEqual(payload);
    expect(JSON.stringify(payload)).not.toContain('supporting');
    const supported = derived('a', 'b', [edges[1]?.ref]);
    const kept = await find(buildProjection({ nodes, edges: [supported, storedEdge('e2', 'b', 'a')] }));
    expect(kept.findings[0]?.evidence[0]).toEqual(supported.ref);
    expect(JSON.parse(JSON.stringify(kept.findings[0]?.payload))).toStrictEqual(kept.findings[0]?.payload);
  });
});

describe('the meters and checkpoints of the search', () => {
  const ring = buildProjection({ nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'd'), storedEdge('e4', 'd', 'a')] });
  const loops = (direction: 'directed' | 'undirected') =>
    buildProjection({ nodes: [node('a'), node('b')], edges: [storedEdge('l1', 'a', 'a', { direction, observedAt: '2026-01-01T00:00:00Z' }), storedEdge('l2', 'b', 'b', { direction, observedAt: '2026-01-01T01:00:00Z' })] });
  const fake = (stepsAllowed: number, calls: { checkpoints: number; steps: number }): AlgorithmContext => ({
    read: { value: () => undefined, time: () => ({ first: '2026-01-01T00:00:00Z', last: '2026-01-01T00:00:00Z' }) },
    limits: DEFAULT_LIMITS,
    step: () => {
      calls.steps += 1;
      return calls.steps <= stepsAllowed;
    },
    cycle: () => true,
    checkpoint: async () => {
      calls.checkpoints += 1;
    },
  });
  const counted = async (projection: Projection, settings: JsonObject, stepsAllowed: number) => {
    const calls = { checkpoints: 0, steps: 0 };
    const output = await findCycles.run(prepareInput(projection), settings, fake(stepsAllowed, calls));
    return { calls, output };
  };

  it('charges one step per edge looked at in the setup and the search, and stops at the first false', async () => {
    const whole = await counted(ring, {}, 1_000_000);
    expect(whole.output.findings).toHaveLength(1);
    expect(whole.output.notDone).toBeUndefined();
    const total = whole.calls.steps;
    expect(total).toBe(14);
    const exact = await counted(ring, {}, total);
    expect(exact.output.notDone).toBeUndefined();
    const short = await counted(ring, {}, total - 1);
    expect(short.calls.steps).toBe(total);
    expect(short.output.notDone).toEqual([{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }]);
    const setup = await counted(ring, {}, 2);
    expect(setup.calls.steps).toBe(3);
    expect(setup.output.findings).toEqual([]);
  });

  it('meters the time reads and each starting edge as well, in the time mode', async () => {
    const whole = await counted(loops('directed'), { increasingTime: true }, 1_000_000);
    expect(whole.output.findings).toHaveLength(2);
    const total = whole.calls.steps;
    expect(total).toBe(6);
    expect((await counted(loops('directed'), { increasingTime: true }, total)).output.notDone).toBeUndefined();
    const short = await counted(loops('directed'), { increasingTime: true }, total - 1);
    expect(short.calls.steps).toBe(total);
    expect(short.output.notDone?.[0]?.code).toBe('limit-steps');
    const reads = await counted(loops('directed'), { increasingTime: true }, 3);
    expect(reads.calls.steps).toBe(4);
    expect(reads.output.findings).toEqual([]);
  });

  it('is partial under the real runner with a step limit of 1, in both modes', async () => {
    for (const settings of [{}, { increasingTime: true }]) {
      const result = await find(loops('undirected'), settings, { maxSteps: 1 });
      expect(result.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }] });
    }
  });

  it('checkpoints in bounded batches, so a long setup checkpoints before the search starts', async () => {
    const ids = Array.from({ length: 600 }, (_, at) => `n${String(at).padStart(4, '0')}`);
    const path = buildProjection({ nodes: ids.map((id) => node(id)), edges: ids.slice(1).map((id, at) => storedEdge(`p${String(at).padStart(4, '0')}`, ids[at] ?? id, id)) });
    const calls = { checkpoints: 0, steps: 0 };
    await findCycles.run(prepareInput(path), {}, fake(1_000_000, calls));
    expect(calls.checkpoints).toBeGreaterThanOrEqual(Math.floor(calls.steps / 256));
    expect(calls.checkpoints).toBeGreaterThan(path.nodes.length);
  });
});

describe('undirected and parallel edges', () => {
  const undirected = (id: string, from: string, to: string): ProjectionEdge => storedEdge(id, from, to, { direction: 'undirected' });
  const names = (ids: readonly string[]) => ids.map((id) => node(id));
  const stableIds = (result: Awaited<ReturnType<typeof find>>) => result.findings.map((finding) => walked(finding.payload));

  it('reports an undirected ring once, in the direction whose first edge key is smaller than its last', async () => {
    const result = await find(buildProjection({ nodes: names(['a', 'b', 'c']), edges: [undirected('e1', 'a', 'b'), undirected('e2', 'b', 'c'), undirected('e3', 'c', 'a')] }));
    expect(stableIds(result)).toEqual([{ length: 3, nodes: ['a', 'b', 'c'], edges: ['e1', 'e2', 'e3'] }]);
  });

  it('walks a directed edge only along its direction, and reports the ring once', async () => {
    const result = await find(buildProjection({ nodes: names(['a', 'b', 'c']), edges: [undirected('e1', 'a', 'b'), undirected('e2', 'b', 'c'), storedEdge('e3', 'c', 'a')] }));
    expect(stableIds(result)).toEqual([{ length: 3, nodes: ['a', 'b', 'c'], edges: ['e1', 'e2', 'e3'] }]);
    const against = await find(buildProjection({ nodes: names(['a', 'b', 'c']), edges: [undirected('e1', 'a', 'b'), undirected('e2', 'b', 'c'), storedEdge('e3', 'a', 'c')] }));
    expect(stableIds(against)).toEqual([{ length: 3, nodes: ['a', 'c', 'b'], edges: ['e3', 'e2', 'e1'] }]);
  });

  it('gives exactly one cycle for a ring of mixed edges whose directed edges agree around it', async () => {
    const result = await find(buildProjection({ nodes: names(['a', 'b', 'c', 'd']), edges: [undirected('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), undirected('e3', 'c', 'd'), storedEdge('e4', 'd', 'a')] }));
    expect(stableIds(result)).toEqual([{ length: 4, nodes: ['a', 'b', 'c', 'd'], edges: ['e1', 'e2', 'e3', 'e4'] }]);
  });

  it('finds no cycle where the directed edges disagree around a ring', async () => {
    const result = await find(buildProjection({ nodes: names(['a', 'b', 'c']), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'c', 'b'), undirected('e3', 'c', 'a')] }));
    expect(result.findings).toEqual([]);
  });

  it('finds no cycle of length 2 in two directed edges pointing the same way, or in a single undirected edge', async () => {
    expect((await find(buildProjection({ nodes: names(['a', 'b']), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'a', 'b')] }))).findings).toEqual([]);
    expect((await find(buildProjection({ nodes: names(['a', 'b']), edges: [undirected('e1', 'a', 'b')] }))).findings).toEqual([]);
  });

  it('gives one cycle for a pair of edges directed opposite ways, and three for three undirected parallel edges', async () => {
    const opposite = await find(buildProjection({ nodes: names(['a', 'b']), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'a')] }));
    expect(stableIds(opposite)).toEqual([{ length: 2, nodes: ['a', 'b'], edges: ['e1', 'e2'] }]);
    const three = await find(buildProjection({ nodes: names(['a', 'b']), edges: [undirected('e1', 'a', 'b'), undirected('e2', 'a', 'b'), undirected('e3', 'b', 'a')] }));
    expect(stableIds(three).map((entry) => entry.edges)).toEqual([['e1', 'e2'], ['e1', 'e3'], ['e2', 'e3']]);
  });
});

describe('cycles whose times increase', () => {
  const rule = { increasingTime: true };
  const names = (ids: readonly string[]) => ids.map((id) => node(id));
  const at = (time: string, id: string, from: string, to: string, direction: 'directed' | 'undirected' = 'directed') => storedEdge(id, from, to, { observedAt: time, direction });
  const walkedAll = (result: Awaited<ReturnType<typeof find>>) => result.findings.map((finding) => walked(finding.payload));
  const span = (from: string, to: string, first: string, last: string): ProjectionEdge => aggregateEdge(from, to, { observedFirst: first, observedLast: last });

  it.each(SEEDS)('reports exactly the planted cycles whose times increase, from their earliest edge, and all of them with the rule off (seed %i)', async (seed) => {
    const { projection, expected } = planted(seed, {
      name: 'cycles-timed',
      build(rng) {
        const made = plantCycles(rng, true);
        const answer: CycleExpected = { coverage: made.projection.coverage, cycles: made.cycles };
        return { summary: 'Planted cycles with times', projection: made.projection, expected: answer };
      },
    });
    const kept = await find(projection, rule);
    expect(kept.completion).toEqual({ status: 'complete' });
    expect(kept.findings.map((finding) => walked(finding.payload))).toEqual(walksOf(expected.cycles.filter((cycle) => cycle.increasing)));
    const all = await find(projection);
    expect(all.findings.map((finding) => walked(finding.payload))).toEqual(walksOf(expected.cycles));
  });

  it('does not report a cycle whose consecutive edges share a time, however the instant is written', async () => {
    const same = ['2026-01-01T00:00:00Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.5Z', '2026-01-01T00:00:00.50Z'];
    const pairs: [string, string][] = [[same[0] ?? '', same[1] ?? ''], [same[2] ?? '', same[3] ?? ''], [same[0] ?? '', same[0] ?? '']];
    for (const [first, second] of pairs) expect((await find(buildProjection({ nodes: names(['a', 'b']), edges: [at(first, 'e1', 'a', 'b'), at(second, 'e2', 'b', 'a')] }), rule)).findings).toEqual([]);
  });

  it('orders a difference below a millisecond', async () => {
    const result = await find(buildProjection({ nodes: names(['a', 'b']), edges: [at('2026-01-01T00:00:00.0001Z', 'e1', 'a', 'b'), at('2026-01-01T00:00:00.00011Z', 'e2', 'b', 'a')] }), rule);
    expect(walkedAll(result)).toEqual([{ length: 2, nodes: ['a', 'b'], edges: ['e1', 'e2'] }]);
  });

  it('is strict about a span: an aggregate whose span overlaps the next edge is not before it', async () => {
    const overlapping = [at('2026-01-01T10:00:00Z', 'e1', 'a', 'b'), span('b', 'a', '2026-01-01T09:00:00Z', '2026-01-01T11:00:00Z')];
    expect((await find(buildProjection({ nodes: names(['a', 'b']), edges: overlapping }), rule)).findings).toEqual([]);
    const after = [span('a', 'b', '2026-01-01T09:00:00Z', '2026-01-01T11:00:00Z'), at('2026-01-01T10:30:00Z', 'e2', 'b', 'a')];
    expect((await find(buildProjection({ nodes: names(['a', 'b']), edges: after }), rule)).findings).toEqual([]);
    const clear = [at('2026-01-01T10:00:00Z', 'e1', 'a', 'b'), span('b', 'a', '2026-01-01T10:30:00Z', '2026-01-01T11:00:00Z')];
    expect((await find(buildProjection({ nodes: names(['a', 'b']), edges: clear }), rule)).findings).toHaveLength(1);
  });

  it('leaves out a cycle through an edge with no time and counts that edge once, and reads no time with the rule off', async () => {
    const edges = [at('2026-01-01T00:00:00Z', 'e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), at('2026-01-01T02:00:00Z', 'e3', 'c', 'a'), storedEdge('e4', 'c', 'b'), at('2026-01-01T03:00:00Z', 'e5', 'b', 'a')];
    const projection = buildProjection({ nodes: names(['a', 'b', 'c']), edges });
    const ruled = await find(projection, rule);
    expect(ruled.findings.map((finding) => finding.evidence.length)).toEqual([2]);
    expect(ruled.skipped).toEqual([{ code: 'missing-time', count: { quality: 'exact', value: 2, scope: 'input' } }]);
    const plain = await find(projection);
    expect(plain.skipped).toEqual([]);
    expect(plain.findings.length).toBeGreaterThan(ruled.findings.length);
  });

  it('reports a cycle of two undirected edges once, from the end with the smaller node key', async () => {
    for (const [from, to] of [['a', 'b'], ['b', 'a']] as const) {
      const result = await find(buildProjection({ nodes: names(['a', 'b']), edges: [at('2026-01-01T00:00:00Z', 'e1', from, to, 'undirected'), at('2026-01-01T01:00:00Z', 'e2', 'a', 'b', 'undirected')] }), rule);
      expect(walkedAll(result)).toEqual([{ length: 2, nodes: ['a', 'b'], edges: ['e1', 'e2'] }]);
    }
  });

  it('reports an undirected ring once, in the direction in which its times increase', async () => {
    const forward = buildProjection({ nodes: names(['a', 'b', 'c']), edges: [at('2026-01-01T01:00:00Z', 'e1', 'a', 'b', 'undirected'), at('2026-01-01T02:00:00Z', 'e2', 'b', 'c', 'undirected'), at('2026-01-01T03:00:00Z', 'e3', 'c', 'a', 'undirected')] });
    expect(walkedAll(await find(forward, rule))).toEqual([{ length: 3, nodes: ['a', 'b', 'c'], edges: ['e1', 'e2', 'e3'] }]);
    const backward = buildProjection({ nodes: names(['a', 'b', 'c']), edges: [at('2026-01-01T03:00:00Z', 'e1', 'a', 'b', 'undirected'), at('2026-01-01T02:00:00Z', 'e2', 'b', 'c', 'undirected'), at('2026-01-01T01:00:00Z', 'e3', 'c', 'a', 'undirected')] });
    expect(walkedAll(await find(backward, rule))).toEqual([{ length: 3, nodes: ['a', 'c', 'b'], edges: ['e3', 'e2', 'e1'] }]);
  });

  it('searches self-edges only at a length of 1, and reports a timed undirected self-edge once', async () => {
    const edges = [at('2026-01-01T00:00:00Z', 'l1', 'a', 'a', 'undirected'), at('2026-01-01T01:00:00Z', 'e1', 'a', 'b', 'undirected'), at('2026-01-01T02:00:00Z', 'e2', 'b', 'a', 'undirected'), at('2026-01-01T03:00:00Z', 'l2', 'b', 'b')];
    const projection = buildProjection({ nodes: names(['a', 'b']), edges });
    const explicit = await find(projection, { ...rule, maxLength: 1 });
    expect(walkedAll(explicit)).toEqual([{ length: 1, nodes: ['a'], edges: ['l1'] }, { length: 1, nodes: ['b'], edges: ['l2'] }]);
    expect(explicit.completion).toEqual({ status: 'complete' });
    const limited = await find(projection, rule, { maxPathLength: 1 });
    expect(walkedAll(limited)).toEqual(walkedAll(explicit));
    expect(limited.completion).toEqual({ status: 'complete' });
    expect(walkedAll(await find(projection, { ...rule, maxLength: 2 })).map((entry) => entry.length)).toEqual([2, 1, 1]);
  });

  it('lists the cycles in the order of their starting edge and then of their edge keys, and a cap keeps that prefix', async () => {
    const edges = [at('2026-01-01T00:00:00Z', 'e1', 'b', 'a', 'undirected'), at('2026-01-01T01:00:00Z', 'e3', 'a', 'b', 'undirected'), at('2026-01-01T02:00:00Z', 'e2', 'b', 'a', 'undirected')];
    const projection = buildProjection({ nodes: names(['a', 'b']), edges });
    expect(walkedAll(await find(projection, rule)).map((entry) => entry.edges)).toEqual([['e1', 'e2'], ['e1', 'e3'], ['e3', 'e2']]);
    const capped = await find(projection, rule, { maxCycles: 1 });
    expect(walkedAll(capped).map((entry) => entry.edges)).toEqual([['e1', 'e2']]);
    expect(capped.completion.status).toBe('partial');
  });
});

describe('the canonical order of nodes of different entity types', () => {
  it('starts a cycle at the node with the smallest canonical key, which need not have the smallest stable ID', async () => {
    const early = { sourceId: 'analysis-source', entityType: 'a-kind', stableId: 'z' };
    const late = { sourceId: 'analysis-source', entityType: 'b-kind', stableId: 'a' };
    const link = (id: string, from: typeof early, to: typeof early): ProjectionEdge => ({ ...storedEdge(id, 'x', 'y'), from, to });
    const projection = buildProjection({ nodes: [{ ref: late, role: 'actor', values: [] }, { ref: early, role: 'actor', values: [] }], edges: [link('e1', early, late), link('e2', late, early)] });
    const result = await find(projection);
    expect(result.findings.map((finding) => walked(finding.payload))).toEqual([{ length: 2, nodes: ['z', 'a'], edges: ['e1', 'e2'] }]);
  });
});
