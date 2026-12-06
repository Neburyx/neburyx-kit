import { checkToolResult, parseToolDescriptor, parseToolResult, type Projection, type ToolResult } from '@neburyx-kit/contracts';
import { CENTRALITY_ALGORITHMS, LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION, createAlgorithmRegistry, createAnalysisRunner, louvainCommunities, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, node, runAlgorithmContract, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { communityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MAX_GROUPS, MAX_GROUP_MEMBERS, RANK_AND_GROUP_COVERAGE_KEY, createRankAndGroupTool, createToolSet, rankAndGroupDescriptor, type ToolImplementation } from './index.ts';
import { rankAndGroupContractCases, toolContractFailures } from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const algorithms = [...CENTRALITY_ALGORITHMS, louvainCommunities];
const runnerOf = (limits?: { defaults: Record<string, number> }): AnalysisRunner => createAnalysisRunner({ registry: createAlgorithmRegistry(algorithms), ...(limits === undefined ? {} : { limits }) });
const spied = (runner: AnalysisRunner) => {
  const run = vi.fn(runner.run);
  return { runner: { run } as AnalysisRunner, run };
};
const resultOf = async (tool: ToolImplementation, args: Record<string, unknown> = {}): Promise<ToolResult> => tool.run(tool.schema.parse(args), control());

const fixture = (seed: number) => {
  const found = generate(seed, communityCases).cases.find((entry) => entry.name === 'community-cliques');
  if (found === undefined) throw new Error('the generator has no community-cliques case');
  return found;
};
const okOutput = (result: ToolResult) => {
  if (result.status !== 'ok') throw new Error(`not ok: ${result.status}`);
  return result.output as {
    measure: string;
    ranking: { node: { stableId: string }; rank: number; score: number; group: string | null }[];
    groups: { id: string; size: number; members: { stableId: string }[] }[];
    rankingDone: boolean;
    groupsDone: boolean;
    nodeCount: unknown;
    rankedCount: unknown;
    groupCount: unknown;
  };
};
const accepted = (result: ToolResult) => {
  const descriptor = parseToolDescriptor(rankAndGroupDescriptor);
  return descriptor.ok ? checkToolResult(descriptor.value, result) : ['descriptor'];
};

describe.each([1, 42, 4294967295])('the rank_and_group tool on the cliques case at seed %i', (seed) => {
  const { projection, expected } = fixture(seed);
  const groups = expected.communities?.groups ?? [];

  it.each(['degree', 'betweenness', 'pagerank'] as const)('lists the %s ranking with each node\'s clique as its group, the cliques as groups, exact counts and an accepted result', async (measure) => {
    const result = await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => projection }), { measure, top: 100 });
    const output = okOutput(result);
    expect(accepted(result)).toEqual([]);
    expect(output.measure).toBe(measure);
    expect(output.rankingDone && output.groupsDone).toBe(true);
    expect(output.groups.map((group) => group.members.map((member) => member.stableId))).toEqual(groups);
    expect(output.groups.map((group) => group.id)).toEqual(['c1', 'c2']);
    expect(output.ranking).toHaveLength(projection.nodes.length);
    expect(output.ranking.map((row) => row.rank)).toEqual(output.ranking.map((_, index) => index + 1));
    const cliqueOf = (id: string) => groups.findIndex((members) => members.includes(id));
    for (const row of output.ranking) expect(row.group).toBe(`c${cliqueOf(row.node.stableId) + 1}`);
    expect(output.nodeCount).toEqual({ quality: 'exact', value: projection.nodes.length, scope: 'input' });
    expect(output.rankedCount).toEqual({ quality: 'exact', value: projection.nodes.length, scope: 'input' });
    expect(output.groupCount).toEqual({ quality: 'exact', value: 2, scope: 'input' });
  });

  it('cites each counted edge once and then the coverage, with the input coverage of the projection', async () => {
    const result = await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => projection }), { measure: 'degree' });
    if (result.status !== 'ok') throw new Error('not ok');
    const elements = result.citations.filter((citation) => citation.kind === 'element');
    expect(elements).toHaveLength(projection.edges.length);
    expect(new Set(elements.map((citation) => JSON.stringify(citation))).size).toBe(elements.length);
    expect(result.citations.at(-1)).toEqual({ kind: 'coverage', key: RANK_AND_GROUP_COVERAGE_KEY });
    expect(result.coverage).toMatchObject({ scope: 'input', retrieved: { ...projection.coverage.retrieved, scope: 'input' } });
  });

  it('gives the same result for the same arguments, and a different seed leaves the cliques the same', async () => {
    const tool = createRankAndGroupTool({ runner: runnerOf(), projection: () => projection });
    expect(await resultOf(tool, { seed: 7 })).toEqual(await resultOf(tool, { seed: 7 }));
    expect(okOutput(await resultOf(tool, { seed: 1 })).groups).toEqual(okOutput(await resultOf(tool, { seed: 99 })).groups);
  });
});

describe('the rank_and_group tool', () => {
  const { projection } = fixture(1);

  it('is offered through the tool set under its name and answers a dispatch with a result the contract parses', async () => {
    const set = createToolSet();
    expect(set.addStarter(createRankAndGroupTool({ runner: runnerOf(), projection: () => projection })).ok).toBe(true);
    expect(set.offers().map((offer) => offer.name)).toEqual(['rank_and_group']);
    const parsed = parseToolResult(JSON.parse(await set.dispatch({ callId: 'c1', name: 'rank_and_group', args: { top: 3 } }, control())));
    expect(parsed.ok && parsed.value.status).toBe('ok');
  });

  it('lists at most top rows, and all nodes when top is above the node count', async () => {
    const tool = createRankAndGroupTool({ runner: runnerOf(), projection: () => projection });
    expect(okOutput(await resultOf(tool, { top: 3 })).ranking).toHaveLength(3);
    expect(okOutput(await resultOf(tool, { top: 100 })).ranking).toHaveLength(projection.nodes.length);
  });

  it('gives a node of no community a null group, and lists its group only when it has two members with a link', async () => {
    const lone: Projection = buildProjection({ nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'a', 'c'), storedEdge('e3', 'b', 'c')] });
    const output = okOutput(await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => lone }), { measure: 'degree', top: 4 }));
    expect(output.ranking.find((row) => row.node.stableId === 'd')?.group).toBeNull();
    expect(output.ranking.filter((row) => row.group === 'c1')).toHaveLength(3);
  });

  it('returns ok with empty lists and exact zeros for a projection with no edge, and an accepted result', async () => {
    const bare: Projection = buildProjection({ nodes: [node('a'), node('b')], edges: [] });
    const result = await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => bare }));
    const output = okOutput(result);
    expect(output).toMatchObject({ ranking: [], groups: [], rankingDone: true, groupsDone: true });
    expect(output.nodeCount).toEqual({ quality: 'exact', value: 2, scope: 'input' });
    expect(output.rankedCount).toEqual({ quality: 'exact', value: 0, scope: 'input' });
    expect(output.groupCount).toEqual({ quality: 'exact', value: 0, scope: 'input' });
    expect(accepted(result)).toEqual([]);
  });

  it('lists at most 25 communities and 20 members of each, and counts all of them', async () => {
    const many = (count: number, size: number): Projection => {
      const ids = Array.from({ length: count * size }, (_, index) => `n${String(index).padStart(4, '0')}`);
      const edges = Array.from({ length: count }, (_, group) =>
        Array.from({ length: size }, (_, a) => Array.from({ length: size - a - 1 }, (_, b) => storedEdge(`e-${group}-${a}-${a + b + 1}`, ids[group * size + a] ?? '', ids[group * size + a + b + 1] ?? ''))).flat(2),
      );
      return buildProjection({ nodes: ids.map((id) => node(id)), edges: edges.flat() });
    };
    const output = okOutput(await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => many(30, 3) }), { top: 5 }));
    expect(output.groups).toHaveLength(MAX_GROUPS);
    expect(output.groupCount).toEqual({ quality: 'exact', value: 30, scope: 'input' });
    const wide = okOutput(await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => many(1, 25) }), { top: 5 }));
    expect(wide.groups[0]?.members).toHaveLength(MAX_GROUP_MEMBERS);
    expect(wide.groups[0]?.size).toBe(25);
  });

  it('starts both runs before either resolves: the measure with only top, and Louvain with only seed and resolution', async () => {
    const started: string[] = [];
    const release: (() => void)[] = [];
    const inner = runnerOf();
    const runner: AnalysisRunner = {
      run: (request) => {
        started.push(`${request.algorithm}:${JSON.stringify(request.settings)}`);
        return new Promise((resolve, reject) => {
          release.push(() => inner.run(request).then(resolve, reject));
        });
      },
    };
    const pending = resultOf(createRankAndGroupTool({ runner, projection: () => projection }), { measure: 'betweenness', top: 4, seed: 5, resolution: 2 });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    expect(started).toEqual(['betweenness_centrality:{"top":4}', `${LOUVAIN_COMMUNITIES_NAME}:{"seed":5,"resolution":2}`]);
    release.forEach((go) => go());
    expect((await pending).status).toBe('ok');
  });

  it('passes the version of each algorithm and the signal to both runs', async () => {
    const { runner, run } = spied(runnerOf());
    const signal = new AbortController().signal;
    await resultOf(createRankAndGroupTool({ runner, projection: () => projection, signal }));
    expect(run.mock.calls.map(([request]) => [request.algorithm, request.version, request.signal])).toEqual([
      ['pagerank', '1.0.0', signal],
      [LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION, signal],
    ]);
  });

  it('returns the finished result unchanged when the signal aborts just as the last of the two runs resolves', async () => {
    const baseline = await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => projection }));
    expect(baseline.status).toBe('ok');
    const controller = new AbortController();
    const inner = runnerOf();
    let resolved = 0;
    const runner: AnalysisRunner = { run: (request) => inner.run(request).then((result) => { resolved += 1; if (resolved === 2) controller.abort(); return result; }) };
    expect(await resultOf(createRankAndGroupTool({ runner, projection: () => projection, signal: controller.signal }))).toEqual(baseline);
    expect(controller.signal.aborted).toBe(true);
  });

  it('still refuses with cancelled when the signal aborts before the runs finish', async () => {
    const controller = new AbortController();
    const inner = runnerOf();
    const runner: AnalysisRunner = { run: (request) => { controller.abort(); return inner.run(request); } };
    expect(await resultOf(createRankAndGroupTool({ runner, projection: () => projection, signal: controller.signal }))).toEqual({ status: 'refused', code: 'cancelled' });
  });

  it('accepts no exact count without a value', async () => {
    const contract = parseToolDescriptor(rankAndGroupDescriptor);
    const ok = await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => projection }));
    if (ok.status !== 'ok' || !contract.ok) throw new Error('setup');
    const unlabelled: ToolResult = { ...ok, output: { ...ok.output, rankedCount: { quality: 'exact', scope: 'input' } } };
    expect(checkToolResult(contract.value, unlabelled).length).toBeGreaterThan(0);
  });

  it('fails with the request error\'s code, and throws any other error after both runs have settled', async () => {
    const unregistered = createAnalysisRunner({ registry: createAlgorithmRegistry([]) });
    expect(await resultOf(createRankAndGroupTool({ runner: unregistered, projection: () => projection }))).toEqual({ status: 'failed', code: 'unknown-algorithm' });
    expect(await resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => ({ nodes: [] }) as unknown as Projection }))).toEqual({ status: 'failed', code: 'invalid-projection' });
    await expect(resultOf(createRankAndGroupTool({ runner: runnerOf(), projection: () => Promise.reject(new Error('the host failed')) }))).rejects.toThrow('the host failed');
    let settled = false;
    const inner = runnerOf();
    const runner: AnalysisRunner = {
      run: (request) => (request.algorithm === 'pagerank' ? Promise.reject(new Error('the runner failed')) : inner.run(request).finally(() => (settled = true))),
    };
    await expect(resultOf(createRankAndGroupTool({ runner, projection: () => projection }))).rejects.toThrow('the runner failed');
    expect(settled).toBe(true);
  });

  it('rejects arguments the schema does not allow before they reach the tool, a projection or a query among them', () => {
    const tool = createRankAndGroupTool({ runner: runnerOf(), projection: () => projection });
    for (const args of rankAndGroupContractCases.invalid) expect(tool.schema.safeParse(args).success).toBe(false);
    for (const args of rankAndGroupContractCases.valid) expect(tool.schema.safeParse(args).success).toBe(true);
  });
});

describe('the contract of rank_and_group', () => {
  const { projection } = fixture(1);
  const tool = () => createRankAndGroupTool({ runner: runnerOf(), projection: () => projection });
  const base = z.strictObject({ measure: z.enum(['degree', 'betweenness', 'pagerank']).optional(), top: z.number().int().min(1).max(100).optional(), seed: z.number().int().min(0).max(4294967295).optional(), resolution: z.number().min(0.1).max(10).optional() });
  const replaced = (change: Readonly<Record<string, unknown>>, schema: ToolImplementation['schema'] = base): ToolImplementation => ({ ...tool(), descriptor: { ...rankAndGroupDescriptor, ...change }, schema });

  it('lists nothing for the tool, and nothing for a compatible replacement', async () => {
    expect(await toolContractFailures(tool(), rankAndGroupContractCases)).toEqual([]);
    expect(await toolContractFailures(replaced({ version: '1.1.0' }), rankAndGroupContractCases)).toEqual([]);
  });

  it('reports a replacement that changes the input schema, or the output schema, as a descriptor change', async () => {
    const input = replaced(
      { inputSchema: { ...rankAndGroupDescriptor.inputSchema, properties: { ...rankAndGroupDescriptor.inputSchema.properties, extra: { type: 'boolean' } } } },
      base.extend({ extra: z.boolean().optional() }),
    );
    expect((await toolContractFailures(input, rankAndGroupContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
    const output = replaced({ outputSchema: { ...rankAndGroupDescriptor.outputSchema, required: ['measure'] } });
    expect((await toolContractFailures(output, rankAndGroupContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
  });

  it('pins the descriptor of version 1.0.0 apart from the tool, so a change to the tool\'s own descriptor shows', () => {
    expect(rankAndGroupContractCases.descriptor).toEqual(rankAndGroupDescriptor);
  });
});

describe('the algorithms under rank_and_group', () => {
  it.each(algorithms.map((algorithm) => [algorithm.name, algorithm] as const))('%s passes the algorithm contract suite', async (_name, algorithm) => {
    await expect(runAlgorithmContract({ algorithm, settings: algorithm.name === 'louvain_communities' ? {} : { top: 3 } })).resolves.toBeUndefined();
  });
});
