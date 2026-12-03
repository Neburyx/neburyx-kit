import { parseAnalysisResult, type AnalysisResult, type Coverage, type Projection, type ProjectionEdge } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisRequestError } from './errors.ts';
import { pathsBetween } from './paths-between.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult, type AnalysisRequest } from './runner.ts';
import { chainProjection, contractProjections, denseProjection } from './testing/contract-projections.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from './testing/projections.ts';
import { runAlgorithmContract } from './testing/contract.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const runner = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), limits: { defaults: { deadlineMs: 20_000 } } });
const frozen = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), clock: () => 0 });

const between = (from: string, to: string, projection: Projection, extra: Partial<AnalysisRequest> = {}): AnalysisRequest => ({
  algorithm: 'paths_between',
  version: '1.0.0',
  settings: { from: elementRef(from), to: elementRef(to) },
  projection,
  ...extra,
});
const run = (from: string, to: string, projection: Projection, extra: Partial<AnalysisRequest> = {}, using = runner): Promise<AnalysisResult> => using.run(between(from, to, projection, extra));
const names = (result: AnalysisResult): string[] => result.findings.map((finding) => (Array.isArray(finding.payload['nodes']) ? finding.payload['nodes'].map((entry) => (typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? String(entry['stableId']) : '?')).join('>') : ''));
const nodesOf = (...ids: string[]) => ids.map((id) => node(id));
const refusal = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof AnalysisRequestError ? { code: error.code, path: error.path } : error;
  }
};
const unknownInput = { quality: 'unknown', scope: 'input' };

describe('bounded paths between chosen elements', () => {
  const fan = buildProjection({ nodes: nodesOf('a', 'b', 'c', 'd'), edges: [storedEdge('e1', 'a', 'd'), storedEdge('e2', 'a', 'b'), storedEdge('e3', 'b', 'd'), storedEdge('e4', 'a', 'c'), storedEdge('e5', 'c', 'd')] });

  it('finds the paths in length order, each citing its edges in order, with an exact length count', async () => {
    const result = await run('a', 'd', fan);
    expect(parseAnalysisResult(result).ok).toBe(true);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(names(result)).toEqual(['a>d', 'a>b>d', 'a>c>d']);
    const ref = (id: string) => elementRef(id);
    const edgeRef = (index: number) => fan.edges[index]?.ref;
    const finding = (route: string[], evidence: number[]) => ({ payload: { nodes: route.map(ref), length: evidence.length, foldedEdges: 0 }, evidence: evidence.map(edgeRef), counts: [{ name: 'length', count: { quality: 'exact', value: evidence.length, scope: 'input' } }] });
    expect(result.findings).toEqual([finding(['a', 'd'], [0]), finding(['a', 'b', 'd'], [1, 2]), finding(['a', 'c', 'd'], [3, 4])]);
  });

  it('gives the same bytes twice and with the nodes and edges listed in reverse', async () => {
    const first = serializeAnalysisResult(await run('a', 'd', fan));
    expect(serializeAnalysisResult(await run('a', 'd', fan))).toBe(first);
    expect(serializeAnalysisResult(await run('a', 'd', { ...fan, nodes: [...fan.nodes].reverse(), edges: [...fan.edges].reverse() }))).toBe(first);
  });

  it('never repeats an element, though an edge leads back', async () => {
    const back = buildProjection({ nodes: nodesOf('a', 'b', 'c'), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'a'), storedEdge('e3', 'a', 'c'), storedEdge('e4', 'b', 'c')] });
    expect(names(await run('a', 'c', back))).toEqual(['a>c', 'a>b>c']);
  });

  it('is partial with limit-path-length when a longer path was cut, and complete when the limit is enough', async () => {
    const chain = chainProjection(5);
    const cut = await run('n1', 'n5', chain, { limits: { maxPathLength: 3 } });
    expect(cut.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-path-length', count: unknownInput }] });
    expect(cut.findings).toEqual([]);
    const whole = await run('n1', 'n5', chain);
    expect(whole.completion).toEqual({ status: 'complete' });
    expect(names(whole)).toEqual(['n1>n2>n3>n4>n5']);
  });

  it('is partial with limit-steps and no finding at a budget of one step', async () => {
    const result = await run('n1', 'n5', chainProjection(5), { limits: { maxSteps: 1 } });
    expect(result.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: unknownInput }] });
    expect(result.findings).toEqual([]);
  });
});

describe('endpoints and settings', () => {
  const projection = buildProjection({ nodes: nodesOf('a', 'b'), edges: [storedEdge('e1', 'a', 'b')] });
  const good = { sourceId: TEST_SOURCE, entityType: TEST_NODE_TYPE, stableId: 'a' };
  const request = (settings: unknown): AnalysisRequest => ({ algorithm: 'paths_between', version: '1.0.0', settings, projection });

  it('throws invalid-settings before the algorithm runs for a missing, empty, extra or unknown key', async () => {
    const spy = vi.fn(pathsBetween.run);
    const guarded = createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...pathsBetween, run: spy }]) });
    const bad: unknown[] = [
      { to: good },
      { from: good },
      { from: { ...good, stableId: '' }, to: good },
      { from: { ...good, sourceId: '' }, to: good },
      { from: { ...good, entityType: '' }, to: good },
      { from: good, to: { ...good, extra: 'x' } },
      { from: good, to: good, query: 'x' },
      { from: good, to: 'b' },
    ];
    for (const settings of bad) expect(await refusal(guarded.run(request(settings)))).toMatchObject({ code: 'invalid-settings' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('matches an element only by its full reference', async () => {
    const other = { ...node('x'), ref: { ...elementRef('x'), entityType: 'other-kind' } };
    const edge = (id: string, kind: string, to: string): ProjectionEdge => ({
      ref: { form: 'stored', sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: kind, to: TEST_NODE_TYPE, stableId: id },
      from: { ...elementRef('x'), entityType: kind },
      to: elementRef(to),
      direction: 'directed',
    });
    const shared = buildProjection({ nodes: [node('x'), other, node('t'), node('u')], edges: [edge('e1', TEST_NODE_TYPE, 't'), edge('e2', 'other-kind', 't'), edge('e3', 'other-kind', 'u'), storedEdge('e4', 'u', 't')] });
    const search = (entityType: string) => runner.run({ algorithm: 'paths_between', version: '1.0.0', settings: { from: { ...elementRef('x'), entityType }, to: elementRef('t') }, projection: shared });
    const plain = await search(TEST_NODE_TYPE);
    const second = await search('other-kind');
    expect(plain.findings.map((finding) => finding.evidence)).toEqual([[shared.edges[0]?.ref]]);
    expect(second.findings.map((finding) => finding.evidence)).toEqual([[shared.edges[1]?.ref], [shared.edges[2]?.ref, shared.edges[3]?.ref]]);
  });

  it('gives no finding when from equals to', async () => {
    const result = await run('a', 'a', projection);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toEqual([]);
  });

  it('gives no finding for an element the input does not hold, and carries the input coverage with only the scopes changed', async () => {
    const page: Coverage = { scope: 'page', retrieved: { quality: 'estimated', value: 2, scope: 'page', observedAt: '2026-03-01T10:00:00Z' }, notRetrieved: { quality: 'lowerBound', value: 9, scope: 'not-retrieved' }, uncounted: 4 };
    const partial = { ...projection, coverage: page };
    for (const [from, to] of [['a', 'missing'], ['missing', 'b']] as const) {
      const result = await run(from, to, partial);
      expect(result.completion).toEqual({ status: 'complete' });
      expect(result.findings).toEqual([]);
      expect(result.input).toEqual({ scope: 'input', retrieved: { quality: 'estimated', value: 2, scope: 'input', observedAt: '2026-03-01T10:00:00Z' }, notRetrieved: page.notRetrieved, uncounted: 4 });
    }
  });
});

describe('direction, parallel, folded and linked edges', () => {
  it('crosses a directed edge only from its from end and an undirected edge both ways', async () => {
    const directed = buildProjection({ nodes: nodesOf('a', 'b'), edges: [storedEdge('e1', 'a', 'b')] });
    expect((await run('b', 'a', directed)).findings).toEqual([]);
    expect(names(await run('a', 'b', directed))).toEqual(['a>b']);
    const undirected = buildProjection({ nodes: nodesOf('a', 'b'), edges: [storedEdge('e1', 'a', 'b', { direction: 'undirected' })] });
    expect(names(await run('b', 'a', undirected))).toEqual(['b>a']);
    expect(names(await run('a', 'b', undirected))).toEqual(['a>b']);
  });

  it('gives a path for each of two parallel edges, each citing its own', async () => {
    const parallel = buildProjection({ nodes: nodesOf('a', 'b'), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'a', 'b')] });
    const result = await run('a', 'b', parallel);
    expect(result.findings.map((finding) => finding.evidence)).toEqual([[parallel.edges[0]?.ref], [parallel.edges[1]?.ref]]);
  });

  it('keeps a folded edge as one aggregate step, with and without member data, and skips nothing for it', async () => {
    for (const projection of [contractProjections.aggregateNone(), contractProjections.aggregateComplete()]) {
      const result = await run('n2', 'n3', projection);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]?.payload).toMatchObject({ length: 1, foldedEdges: 1 });
      expect(result.findings[0]?.evidence).toEqual([projection.edges[1]?.ref]);
      expect(result.skipped.some((skip) => skip.code === 'member-data-unavailable')).toBe(false);
    }
  });

  it('crosses a link through an intermediary citing its reference, and counts an incomplete link without a path', async () => {
    const linked = contractProjections.twoLegLink();
    const result = await run('n3', 'n4', linked);
    expect(result.findings[0]?.evidence).toEqual([linked.edges[1]?.ref]);
    expect(linked.edges[1]?.ref).toMatchObject({ form: 'via', intermediary: elementRef('t-x1') });
    const both = { ...linked, incompleteLinks: [{ intermediary: elementRef('t-x9'), reasons: ['leg-missing' as const] }] };
    const mixed = await run('n3', 'n4', both);
    expect(names(mixed)).toEqual(['n3>n4']);
    expect(mixed.findings[0]?.evidence).toEqual([linked.edges[1]?.ref]);
    expect(mixed.skipped.find((skip) => skip.code === 'incomplete-link')?.count).toEqual({ quality: 'exact', value: 1, scope: 'input' });
    expect((await run('n1', 'n3', both)).findings).toEqual([]);
  });
});

describe('honest limits, deadline and cancellation', () => {
  it('does not report a branch that could only come back through the path', async () => {
    const back = buildProjection({ nodes: nodesOf('s', 'x', 'y', 't'), edges: [storedEdge('e1', 's', 'x', { direction: 'undirected' }), storedEdge('e2', 'x', 'y', { direction: 'undirected' }), storedEdge('e3', 's', 't', { direction: 'undirected' })] });
    const result = await run('s', 't', back, { limits: { maxPathLength: 1 } });
    expect(result.completion).toEqual({ status: 'complete' });
    expect(names(result)).toEqual(['s>t']);
  });

  it('does not report a branch from which the target cannot be reached', async () => {
    const dead = buildProjection({ nodes: nodesOf('s', 'z', 't'), edges: [storedEdge('e1', 's', 'z'), storedEdge('e2', 's', 't')] });
    const result = await run('s', 't', dead, { limits: { maxPathLength: 1 } });
    expect(result.completion).toEqual({ status: 'complete' });
    expect(names(result)).toEqual(['s>t']);
  });

  const twoRoutes = buildProjection({ nodes: nodesOf('s', 'm', 't'), edges: [storedEdge('e1', 's', 't'), storedEdge('e2', 's', 'm'), storedEdge('e3', 'm', 't')] });

  it('stops on the exact budget, before any path and after the first, with a stable deterministic result', async () => {
    const early = await run('s', 't', twoRoutes, { limits: { maxSteps: 6 } }, frozen);
    expect(early.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: unknownInput }] });
    expect(early.findings).toEqual([]);
    const late = await run('s', 't', twoRoutes, { limits: { maxSteps: 8 } }, frozen);
    expect(late.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: unknownInput }] });
    expect(names(late)).toEqual(['s>t']);
    const almost = await run('s', 't', twoRoutes, { limits: { maxSteps: 11 } }, frozen);
    expect(names(almost)).toEqual(['s>t']);
    expect(almost.completion).toEqual({ status: 'partial', notDone: [{ code: 'limit-steps', count: unknownInput }] });
    const whole = await run('s', 't', twoRoutes, { limits: { maxSteps: 12 } }, frozen);
    expect(names(whole)).toEqual(['s>t', 's>m>t']);
    expect(whole.completion).toEqual({ status: 'complete' });
    const reversed = { ...twoRoutes, nodes: [...twoRoutes.nodes].reverse(), edges: [...twoRoutes.edges].reverse() };
    for (const budget of [6, 8, 11]) {
      const again = serializeAnalysisResult(await run('s', 't', twoRoutes, { limits: { maxSteps: budget } }, frozen));
      expect(serializeAnalysisResult(await run('s', 't', twoRoutes, { limits: { maxSteps: budget } }, frozen))).toBe(again);
      expect(serializeAnalysisResult(await run('s', 't', reversed, { limits: { maxSteps: budget } }, frozen))).toBe(again);
    }
  });

  it('is refused with cancelled after the search has started', async () => {
    const controller = new AbortController();
    const result = await run('n1', 'n2', denseProjection(6), { signal: controller.signal, onProgress: ({ steps }) => steps >= 5 && controller.abort() });
    expect(result.completion).toEqual({ status: 'refused', code: 'cancelled' });
    expect(result.findings).toEqual([]);
  });

  it('is refused with deadline after the search has started', async () => {
    let now = 0;
    const timed = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), clock: () => now });
    const result = await run('n1', 'n2', denseProjection(6), { limits: { deadlineMs: 1_000 }, onProgress: ({ steps }) => steps >= 5 && (now += 1_000_000) }, timed);
    expect(result.completion).toEqual({ status: 'refused', code: 'deadline' });
    expect(result.findings).toEqual([]);
  });

  it('answers a disconnected pair complete even on a budget of one step', async () => {
    const apart = buildProjection({ nodes: nodesOf('s', 'z', 't'), edges: [storedEdge('e1', 's', 'z')] });
    const result = await run('s', 't', apart, { limits: { maxSteps: 1 } });
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings).toEqual([]);
  });

  it('accepts a large path limit the host raised, on a tiny projection', async () => {
    const wide = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), limits: { ceilings: { maxPathLength: 4_294_967_295 }, defaults: { maxPathLength: 4_294_967_295 } } });
    const small = buildProjection({ nodes: nodesOf('s', 't'), edges: [storedEdge('e1', 's', 't')] });
    expect(names(await run('s', 't', small, {}, wide))).toEqual(['s>t']);
    expect((await run('s', 's', small, {}, wide)).completion).toEqual({ status: 'complete' });
  });

  it('lets a host callback run between progress points of the search and of the finishing of a step-stopped result', async () => {
    let now = 0;
    let handled = 0;
    let running = true;
    const tick = (): void => {
      handled += 1;
      if (running) setImmediate(tick);
    };
    setImmediate(tick);
    const raised = { defaults: { deadlineMs: 1e12 }, ceilings: { deadlineMs: 1e12 } };
    const stepping = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), clock: () => now, limits: raised });
    const points: { steps: number; handled: number }[] = [];
    const maxSteps = 20_000;
    try {
      const result = await run('n1', 'n2', denseProjection(9), { limits: { maxSteps, maxPathLength: 8 }, onProgress: ({ steps }) => {
        now += 10;
        points.push({ steps, handled });
      } }, stepping);
      expect(result.completion.status).toBe('partial');
      expect(result.findings.length).toBeGreaterThan(64);
    } finally {
      running = false;
    }
    const grows = (phase: typeof points) => phase.length > 2 && (phase.at(-1)?.handled ?? 0) > (phase[0]?.handled ?? 0) && phase.every((point, index) => index === 0 || point.handled > (phase[index - 1]?.handled ?? 0));
    expect(grows(points.filter((point) => point.steps <= maxSteps))).toBe(true);
    expect(grows(points.filter((point) => point.steps > maxSteps))).toBe(true);
  });
});

describe('bounded work between checkpoints', () => {
  const wide = { defaults: { deadlineMs: 1e12, maxPathLength: 400 }, ceilings: { deadlineMs: 1e12, maxPathLength: 400 } };
  const trailingPoints = async (size: number): Promise<number> => {
    const stepping = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), limits: wide });
    const steps: number[] = [];
    const result = await run('n1', `n${size}`, chainProjection(size), { onProgress: (progress) => steps.push(progress.steps) }, stepping);
    expect(result.findings).toHaveLength(1);
    const last = steps.at(-1) ?? 0;
    return steps.filter((value) => value === last).length;
  };

  it('checkpoints in proportion to the length of a path while building it and while unwinding the search', async () => {
    const short = await trailingPoints(60);
    const long = await trailingPoints(300);
    expect(long - short).toBeGreaterThanOrEqual(8);
  });

  it('finishes many distinct lengths found longest first with a checkpoint for each, not one shifting batch', async () => {
    const routes = 130;
    const nodes = [node('s'), node('t')];
    const edges: ProjectionEdge[] = [];
    for (let route = routes; route >= 1; route -= 1) {
      const id = String(1000 - route);
      const stops = ['s', ...Array.from({ length: route - 1 }, (_, index) => `r${route}-${index}`), 't'];
      nodes.push(...stops.slice(1, -1).map((stop) => node(stop)));
      stops.slice(1).forEach((stop, index) => edges.push(storedEdge(`${index === 0 ? 'a' : 'b'}${id}-${index}`, stops[index] ?? 's', stop)));
    }
    const stepping = createAnalysisRunner({ registry: createAlgorithmRegistry([pathsBetween]), limits: { defaults: { deadlineMs: 1e12, maxPathLength: routes, maxElements: 10_000, maxEdges: 10_000 }, ceilings: { deadlineMs: 1e12, maxPathLength: routes } } });
    const steps: number[] = [];
    const shifting = vi.spyOn(Array.prototype, 'splice');
    const result = await run('s', 't', buildProjection({ nodes, edges }), { onProgress: (progress) => steps.push(progress.steps) }, stepping);
    const shifts = shifting.mock.calls.length;
    shifting.mockRestore();
    expect(shifts).toBeLessThan(routes);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(result.findings.map((finding) => finding.payload['length'])).toEqual(Array.from({ length: routes }, (_, index) => index + 1));
    const last = steps.at(-1) ?? 0;
    expect(steps.filter((value) => value === last).length).toBeGreaterThanOrEqual(routes);
  });

  it('orders findings by length when the search finds the longer ones first', async () => {
    const mixed = buildProjection({
      nodes: nodesOf('s', 'a', 'b', 'c', 't'),
      edges: [storedEdge('e1', 's', 'a'), storedEdge('e2', 'a', 'b'), storedEdge('e3', 'b', 't'), storedEdge('e4', 's', 'c'), storedEdge('e5', 'c', 't'), storedEdge('e6', 's', 't')],
    });
    expect(names(await run('s', 't', mixed))).toEqual(['s>t', 's>c>t', 's>a>b>t']);
  });
});

describe('the shipped contract suite', () => {
  it('passes for paths_between between two elements two edges apart on the suite chain', () =>
    runAlgorithmContract({ algorithm: pathsBetween, settings: { from: elementRef('n1'), to: elementRef('n3') }, usesPathLength: true }));
});

