import { BroadcastChannel } from 'node:worker_threads';
import type { AnalysisResult, Projection, ToolResult } from '@neburyx-kit/contracts';
import { CENTRALITY_ALGORITHMS, LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION, createAlgorithmRegistry, createAnalysisRunner, louvainCommunities, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { communityCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { createRankAndGroupTool, createToolSet, rankAndGroupDescriptor, type ToolImplementation } from './index.ts';
import { rankAndGroupContractCases, toolContractFailures } from './testing/index.ts';
import { HEARTBEAT_CHANNEL, holdingProbeAlgorithm } from '../test-support/rank-and-group-probe.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const cliques = (() => {
  const found = generate(1, communityCases).cases.find((entry) => entry.name === 'community-cliques');
  if (found === undefined) throw new Error('the generator has no community-cliques case');
  return found.projection;
})();
const real: AnalysisRunner = createAnalysisRunner({ registry: createAlgorithmRegistry([...CENTRALITY_ALGORITHMS, louvainCommunities]) });
const resultOf = (tool: ToolImplementation, args: Record<string, unknown> = {}): Promise<ToolResult> => tool.run(tool.schema.parse(args), control());
const edgeCount = cliques.edges.length;

/** The real runner, except that the algorithms named give a result refused with the code named, and no finding. */
const refusing = (codes: Readonly<Record<string, string>>): AnalysisRunner => ({
  run: async (request) => {
    const result = await real.run(request);
    const code = codes[request.algorithm];
    return code === undefined ? result : ({ ...result, findings: [], completion: { status: 'refused', code } } as AnalysisResult);
  },
});

describe('a part stopped by a limit', () => {
  it('returns the groups, their evidence and an unknown ranked count, with the stop named, when the measure stops', async () => {
    const result = await resultOf(createRankAndGroupTool({ runner: refusing({ pagerank: 'limit-steps' }), projection: () => cliques }));
    if (result.status !== 'partial') throw new Error(`not partial: ${result.status}`);
    expect(result.omitted).toEqual([{ code: 'limit-steps' }]);
    expect(result.output).toMatchObject({ ranking: [], rankingDone: false, groupsDone: true, rankedCount: { quality: 'unknown', scope: 'input' }, groupCount: { quality: 'exact', value: 2, scope: 'input' } });
    expect((result.output['groups'] as unknown[]).length).toBe(2);
    expect(result.output['nodeCount']).toEqual({ quality: 'exact', value: cliques.nodes.length, scope: 'input' });
    expect(result.citations.filter((citation) => citation.kind === 'element')).toHaveLength(edgeCount);
    expect(result.citations.at(-1)).toEqual({ kind: 'coverage', key: 'analysis-input' });
  });

  it.each(['limit-steps', 'deadline'])('returns the ranking with a null group on every row and an unknown group count, with %s named, when Louvain stops', async (code) => {
    const result = await resultOf(createRankAndGroupTool({ runner: refusing({ [LOUVAIN_COMMUNITIES_NAME]: code }), projection: () => cliques }), { measure: 'degree', top: 100 });
    if (result.status !== 'partial') throw new Error(`not partial: ${result.status}`);
    expect(result.omitted).toEqual([{ code }]);
    const ranking = result.output['ranking'] as { group: string | null }[];
    expect(ranking).toHaveLength(cliques.nodes.length);
    expect(ranking.every((row) => row.group === null)).toBe(true);
    expect(result.output).toMatchObject({ groups: [], groupsDone: false, rankingDone: true, groupCount: { quality: 'unknown', scope: 'input' }, rankedCount: { quality: 'exact', value: cliques.nodes.length } });
    expect(result.output['nodeCount']).toEqual({ quality: 'exact', value: cliques.nodes.length, scope: 'input' });
    expect(result.citations.filter((citation) => citation.kind === 'element')).toHaveLength(edgeCount);
  });

  it('refuses with the measure\'s code and nothing else when both parts stop', async () => {
    const result = await resultOf(createRankAndGroupTool({ runner: refusing({ pagerank: 'deadline', [LOUVAIN_COMMUNITIES_NAME]: 'limit-steps' }), projection: () => cliques }));
    expect(result).toEqual({ status: 'refused', code: 'deadline' });
  });

  it('refuses with cancelled when a part was cancelled, even when the other completed', async () => {
    const result = await resultOf(createRankAndGroupTool({ runner: refusing({ [LOUVAIN_COMMUNITIES_NAME]: 'cancelled' }), projection: () => cliques }));
    expect(result).toEqual({ status: 'refused', code: 'cancelled' });
  });

  it('stops with the real runner\'s limit: a step limit of one refuses both parts', async () => {
    const tight = createAnalysisRunner({ registry: createAlgorithmRegistry([...CENTRALITY_ALGORITHMS, louvainCommunities]), limits: { defaults: { maxSteps: 1 } } });
    expect(await resultOf(createRankAndGroupTool({ runner: tight, projection: () => cliques }))).toEqual({ status: 'refused', code: 'limit-steps' });
  });
});

/** A stand-in for a host's other requests: a handler every 10 ms on the main thread, counting how many ran. */
const startRequests = () => {
  let handled = 0;
  const timer = setInterval(() => {
    handled += 1;
  }, 10);
  return {
    stop: () => {
      clearInterval(timer);
      return { handled };
    },
  };
};

const listen = () => {
  const channel = new BroadcastChannel(HEARTBEAT_CHANNEL);
  let beats = 0;
  channel.onmessage = () => {
    beats += 1;
  };
  return { count: () => beats, close: () => channel.close() };
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The tool over a runner whose Louvain never answers: the real centrality runs beside a held worker, and `onProgress` is added to the request of the held algorithm only, so that it marks the worker's start. */
async function holdingRun(runnerLimits: { defaults: Record<string, number> }, extra: (stop: () => void) => { signal?: AbortSignal; onProgress: () => void }) {
  const inner = createAnalysisRunner({ registry: createAlgorithmRegistry([...CENTRALITY_ALGORITHMS, holdingProbeAlgorithm(LOUVAIN_COMMUNITIES_NAME, LOUVAIN_COMMUNITIES_VERSION)]), limits: runnerLimits });
  const beats = listen();
  const requests = startRequests();
  let started = 0;
  let stoppedAt = 0;
  const options = extra(() => {
    stoppedAt = performance.now();
  });
  const runner: AnalysisRunner = {
    run: (request) =>
      request.algorithm !== LOUVAIN_COMMUNITIES_NAME
        ? inner.run(request)
        : inner.run({
            ...request,
            onProgress: () => {
              started += 1;
              options.onProgress();
            },
          }),
  };
  const startedAt = performance.now();
  const result = await resultOf(createRankAndGroupTool({ runner, projection: () => cliques, ...(options.signal === undefined ? {} : { signal: options.signal }) }), { measure: 'degree', top: 100 });
  const returnedAt = performance.now();
  const handled = requests.stop().handled;
  const beatsAtReturn = beats.count();
  await wait(100);
  const during = beats.count();
  await wait(500);
  const beatsAfter = beats.count() - during;
  beats.close();
  return { result, started, handled, beatsAtReturn, beatsAfter, elapsed: returnedAt - startedAt, sinceStop: returnedAt - stoppedAt };
}

describe('a part that cannot finish', () => {
  it('returns the ranking and names the deadline within 3000 ms when Louvain\'s worker is held past a 2000 ms deadline, with no worker left and the host kept responsive', async () => {
    const outcome = await holdingRun({ defaults: { deadlineMs: 2000 } }, () => ({ onProgress: () => undefined }));
    const { result } = outcome;
    if (result.status !== 'partial') throw new Error(`not partial: ${result.status}`);
    expect(result.omitted).toEqual([{ code: 'deadline' }]);
    expect(result.output).toMatchObject({ rankingDone: true, groupsDone: false, groups: [], groupCount: { quality: 'unknown', scope: 'input' } });
    expect((result.output['ranking'] as unknown[]).length).toBe(cliques.nodes.length);
    expect(result.citations.filter((citation) => citation.kind === 'element')).toHaveLength(edgeCount);
    expect(outcome.started).toBeGreaterThan(0);
    expect(outcome.beatsAtReturn).toBeGreaterThan(0);
    expect(outcome.elapsed).toBeLessThan(3000);
    expect(outcome.handled).toBeGreaterThanOrEqual(1);
    expect(outcome.beatsAfter).toBe(0);
  });

  it('refuses with cancelled within 1000 ms of an abort after the worker has started, and leaves no worker', async () => {
    const controller = new AbortController();
    const outcome = await holdingRun({ defaults: {} }, (stop) => ({
      signal: controller.signal,
      onProgress: () => {
        setTimeout(() => {
          stop();
          controller.abort();
        }, 200);
      },
    }));
    expect(outcome.started).toBeGreaterThan(0);
    expect(outcome.beatsAtReturn).toBeGreaterThan(0);
    expect(outcome.result).toEqual({ status: 'refused', code: 'cancelled' });
    expect(outcome.sinceStop).toBeLessThan(1000);
    expect(outcome.handled).toBeGreaterThanOrEqual(1);
    expect(outcome.beatsAfter).toBe(0);
  });
});

describe('errors', () => {
  it('fails with the request error\'s code', async () => {
    const empty = createAnalysisRunner({ registry: createAlgorithmRegistry([]) });
    expect(await resultOf(createRankAndGroupTool({ runner: empty, projection: () => cliques }))).toEqual({ status: 'failed', code: 'unknown-algorithm' });
  });

  it('throws any other error only after the other run has settled', async () => {
    let louvainSettled = false;
    const runner: AnalysisRunner = {
      run: (request) =>
        request.algorithm === LOUVAIN_COMMUNITIES_NAME
          ? wait(150).then(() => {
              louvainSettled = true;
              return real.run(request);
            })
          : Promise.reject(new Error('the measure failed')),
    };
    await expect(resultOf(createRankAndGroupTool({ runner, projection: () => cliques }))).rejects.toThrow('the measure failed');
    expect(louvainSettled).toBe(true);
  });
});

describe('registration', () => {
  const tool = () => createRankAndGroupTool({ runner: real, projection: () => cliques });
  const args = { measure: 'degree', top: 3 };

  it('accepts a replacement of version 1.1.0 with the same schemas, refuses one that changes a schema, and runs the replacement', async () => {
    const set = createToolSet();
    set.addStarter(tool());
    const calls: unknown[] = [];
    const replacement: ToolImplementation = { ...tool(), descriptor: { ...rankAndGroupDescriptor, version: '1.1.0' }, run: (given) => (calls.push(given), Promise.resolve({ status: 'refused', code: 'x' })) };
    expect(set.replace('rank_and_group', replacement).ok).toBe(true);
    await set.dispatch({ callId: 'c1', name: 'rank_and_group', args }, control());
    expect(calls).toEqual([args]);
    const changed: ToolImplementation = { ...tool(), descriptor: { ...rankAndGroupDescriptor, outputSchema: { ...rankAndGroupDescriptor.outputSchema, required: ['measure'] } } };
    const refused = createToolSet();
    refused.addStarter(tool());
    const outcome = refused.replace('rank_and_group', changed);
    expect(outcome.ok).toBe(false);
    expect((await toolContractFailures(changed, rankAndGroupContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
  });

  it('lets a wrapper see the arguments and the result, and drop removes the offer', async () => {
    const set = createToolSet();
    set.addStarter(tool());
    const seen: { args: unknown; status?: string }[] = [];
    set.wrap('rank_and_group', async (given, ctl, inner) => {
      const entry: { args: unknown; status?: string } = { args: given };
      seen.push(entry);
      const result = await inner(given, ctl);
      entry.status = result.status;
      return result;
    });
    await set.dispatch({ callId: 'c1', name: 'rank_and_group', args }, control());
    expect(seen).toEqual([{ args, status: 'ok' }]);
    expect(set.drop('rank_and_group').ok).toBe(true);
    expect(set.offers()).toEqual([]);
  });

  it('is omitted by default when a host tool has its name, and offered under an alias with the alias choice', () => {
    const host = (): ToolImplementation => tool();
    const omitted = createToolSet();
    omitted.addStarter(tool());
    omitted.addHost(host());
    expect(omitted.offers().map((offer) => offer.name)).toEqual(['rank_and_group']);
    expect(omitted.entries().find((entry) => entry.origin === 'starter')?.offeredName).toBeUndefined();
    const aliased = createToolSet();
    aliased.addHost(host());
    aliased.addStarter(tool(), { onCollision: 'alias' });
    expect(aliased.offers().map((offer) => offer.name).sort()).toEqual(['rank_and_group', 'rank_and_group_starter']);
    const reserved = createToolSet({ reserved: ['rank_and_group'] });
    reserved.addStarter(tool());
    expect(reserved.offers()).toEqual([]);
  });
});
