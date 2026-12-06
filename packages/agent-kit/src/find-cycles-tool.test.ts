import { readFileSync } from 'node:fs';
import { checkToolResult, parseToolDescriptor, parseToolResult, type Projection, type ToolResult } from '@neburyx-kit/contracts';
import { createAlgorithmRegistry, createAnalysisRunner, findCycles, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, node, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FIND_CYCLES_COVERAGE_KEY, createFindCyclesTool, createToolSet, findCyclesDescriptor, type ToolImplementation } from './index.ts';
import { findCyclesContractCases, toolContractFailures } from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const control = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const names = (ids: readonly string[]) => ids.map((id) => node(id));
const ring: Projection = buildProjection({ nodes: names(['a', 'b', 'c']), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a')] });
const tree: Projection = buildProjection({ nodes: names(['a', 'b']), edges: [storedEdge('e1', 'a', 'b')] });
const dense: Projection = buildProjection({ nodes: names(['a', 'b', 'c', 'd']), edges: ['a', 'b', 'c', 'd'].flatMap((from) => ['a', 'b', 'c', 'd'].filter((to) => to !== from).map((to) => storedEdge(`x-${from}-${to}`, from, to))) });

const runnerOf = (limits?: { defaults: Record<string, number> }, algorithms = [findCycles]): AnalysisRunner => createAnalysisRunner({ registry: createAlgorithmRegistry(algorithms), ...(limits === undefined ? {} : { limits }) });
const spied = (runner: AnalysisRunner) => {
  const run = vi.fn(runner.run);
  return { runner: { run } as AnalysisRunner, run };
};

const resultOf = async (tool: ToolImplementation, args: Record<string, unknown> = {}): Promise<ToolResult> => {
  const parsed = tool.schema.parse(args);
  return tool.run(parsed, control());
};
const names_of = (result: ToolResult) => (result.status === 'ok' || result.status === 'partial' ? result.citations : []);

describe('the find_cycles tool', () => {
  it('returns the contract ok result through the tool set: cycles, an exact count, one element citation per edge, a coverage citation and the input coverage', async () => {
    const { runner, run } = spied(runnerOf());
    const projection = vi.fn(() => ring);
    const signal = new AbortController().signal;
    const tool = createFindCyclesTool({ runner, projection, signal });
    const set = createToolSet();
    expect(set.addStarter(tool).ok).toBe(true);
    expect(set.offers().map((offer) => offer.name)).toEqual(['find_cycles']);
    const text = await set.dispatch({ callId: 'c1', name: 'find_cycles', args: { maxLength: 3 } }, control());
    const result = parseToolResult(JSON.parse(text));
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.status !== 'ok') throw new Error('not ok');
    const descriptor = parseToolDescriptor(findCyclesDescriptor);
    expect(descriptor.ok && checkToolResult(descriptor.value, result.value)).toEqual([]);
    expect(result.value.output['cycleCount']).toEqual({ quality: 'exact', value: 1, scope: 'input' });
    expect((result.value.output['cycles'] as unknown[]).length).toBe(1);
    expect(result.value.citations.filter((citation) => citation.kind === 'element')).toHaveLength(3);
    expect(result.value.citations.filter((citation) => citation.kind === 'coverage')).toEqual([{ kind: 'coverage', key: FIND_CYCLES_COVERAGE_KEY }]);
    expect(result.value.coverage).toEqual({ scope: 'input', retrieved: { quality: 'exact', value: 3, scope: 'input' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 3 }, projection: ring, signal });
    expect(projection).toHaveBeenCalledTimes(1);
  });

  it('returns an exact zero and the coverage citation when there is no cycle, and the result is accepted', async () => {
    const result = await resultOf(createFindCyclesTool({ runner: runnerOf(), projection: () => tree }));
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.output).toEqual({ cycles: [], cycleCount: { quality: 'exact', value: 0, scope: 'input' } });
    expect(result.citations).toEqual([{ kind: 'coverage', key: FIND_CYCLES_COVERAGE_KEY }]);
    const descriptor = parseToolDescriptor(findCyclesDescriptor);
    expect(descriptor.ok && checkToolResult(descriptor.value, result)).toEqual([]);
  });

  it('cites each edge once in the order the cycles first use it, when cycles share an edge, then the coverage', async () => {
    const shared = buildProjection({ nodes: names(['a', 'b', 'c']), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a'), storedEdge('e4', 'b', 'a')] });
    const result = await resultOf(createFindCyclesTool({ runner: runnerOf(), projection: () => shared }));
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect((result.output['cycles'] as { edges: { stableId: string }[] }[]).map((cycle) => cycle.edges.map((edge) => edge.stableId))).toEqual([['e1', 'e2', 'e3'], ['e1', 'e4']]);
    expect(result.citations.map((citation) => (citation.kind === 'element' && 'stableId' in citation.ref ? citation.ref.stableId : citation.kind))).toEqual(['e1', 'e2', 'e3', 'e4', 'coverage']);
  });

  it('refuses with only the run\'s code when the run is refused', async () => {
    const result = await resultOf(createFindCyclesTool({ runner: runnerOf({ defaults: { maxElements: 1 } }), projection: () => ring }));
    expect(result).toEqual({ status: 'refused', code: 'limit-elements' });
  });

  it('is partial with each code and count the run gave, a lower-bound count, and the coverage and citations even with no cycle listed', async () => {
    const capped = await resultOf(createFindCyclesTool({ runner: runnerOf({ defaults: { maxCycles: 2 } }), projection: () => dense }));
    expect(capped.status).toBe('partial');
    if (capped.status === 'partial') {
      expect(capped.omitted).toEqual([{ code: 'limit-cycles', count: { quality: 'lowerBound', value: 1, scope: 'input' } }]);
      expect(capped.output['cycleCount']).toEqual({ quality: 'lowerBound', value: 2, scope: 'input' });
      expect(capped.coverage).toEqual(dense.coverage);
      expect(parseToolResult(capped).ok).toBe(true);
    }
    const empty = await resultOf(createFindCyclesTool({ runner: runnerOf({ defaults: { maxSteps: 1 } }), projection: () => ring }));
    expect(empty.status).toBe('partial');
    if (empty.status === 'partial') {
      expect(empty.output['cycleCount']).toEqual({ quality: 'lowerBound', value: 0, scope: 'input' });
      expect(empty.omitted).toEqual([{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }]);
      expect(names_of(empty)).toEqual([{ kind: 'coverage', key: FIND_CYCLES_COVERAGE_KEY }]);
      expect(empty.coverage).toEqual(ring.coverage);
      const descriptor = parseToolDescriptor(findCyclesDescriptor);
      expect(descriptor.ok && checkToolResult(descriptor.value, empty)).toEqual([]);
    }
    const both = await resultOf(createFindCyclesTool({ runner: runnerOf({ defaults: { maxPathLength: 2, maxCycles: 1 } }), projection: () => dense }), { maxLength: 5 });
    expect(both.status === 'partial' && both.omitted).toEqual([
      { code: 'limit-path-length', count: { quality: 'unknown', scope: 'input' } },
      { code: 'limit-cycles', count: { quality: 'lowerBound', value: 1, scope: 'input' } },
    ]);
    const length = await resultOf(createFindCyclesTool({ runner: runnerOf({ defaults: { maxPathLength: 2 } }), projection: () => ring }), { maxLength: 5 });
    expect(length.status === 'partial' && length.omitted.map((entry) => entry.code)).toEqual(['limit-path-length']);
  });

  it.each([{ maxLength: 0 }, { maxLength: 9 }, { maxLength: 1.5 }, { maxLength: '3' }, { increasingTime: 'yes' }, { projection: { nodes: [] } }, { query: 'x' }, { maxSteps: 1 }])(
    'refuses the arguments %j before the projection or the runner is touched',
    async (args) => {
      const { runner, run } = spied(runnerOf());
      const projection = vi.fn(() => ring);
      const set = createToolSet();
      set.addStarter(createFindCyclesTool({ runner, projection }));
      expect(JSON.parse(await set.dispatch({ callId: 'c', name: 'find_cycles', args }, control()))).toEqual({ status: 'failed', code: 'invalid-arguments' });
      expect(run).not.toHaveBeenCalled();
      expect(projection).not.toHaveBeenCalled();
    },
  );

  it('fails with the request error\'s code for an unregistered algorithm or a projection that fails the contract, and throws any other error', async () => {
    expect(await resultOf(createFindCyclesTool({ runner: runnerOf(undefined, []), projection: () => ring }))).toEqual({ status: 'failed', code: 'unknown-algorithm' });
    expect(await resultOf(createFindCyclesTool({ runner: runnerOf(), projection: () => ({ nodes: [] }) as unknown as Projection }))).toEqual({ status: 'failed', code: 'invalid-projection' });
    await expect(resultOf(createFindCyclesTool({ runner: runnerOf(), projection: () => Promise.reject(new Error('the host failed')) }))).rejects.toThrow('the host failed');
    const broken: AnalysisRunner = { run: () => Promise.reject(new Error('the runner failed')) };
    await expect(resultOf(createFindCyclesTool({ runner: broken, projection: () => ring }))).rejects.toThrow('the runner failed');
  });
});

describe('the contract of find_cycles', () => {
  const tool = () => createFindCyclesTool({ runner: runnerOf(), projection: () => ring });
  const replaced = (change: Readonly<Record<string, unknown>>, schema = z.strictObject({ maxLength: z.number().int().min(1).max(8).optional(), increasingTime: z.boolean().optional() })): ToolImplementation => ({ ...tool(), descriptor: { ...findCyclesDescriptor, ...change }, schema });

  it('lists nothing for the tool, and nothing for a compatible replacement', async () => {
    expect(await toolContractFailures(tool(), findCyclesContractCases)).toEqual([]);
    expect(await toolContractFailures(replaced({ version: '1.1.0' }), findCyclesContractCases)).toEqual([]);
  });

  it('reports a replacement that changes the input schema, and one that changes the output schema, each as a descriptor change', async () => {
    const input = replaced(
      { inputSchema: { ...findCyclesDescriptor.inputSchema, properties: { ...(findCyclesDescriptor.inputSchema.properties as Record<string, unknown>), extra: { type: 'boolean' } } } },
      z.strictObject({ maxLength: z.number().int().min(1).max(8).optional(), increasingTime: z.boolean().optional(), extra: z.boolean().optional() }),
    );
    expect((await toolContractFailures(input, findCyclesContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
    const output = replaced({ outputSchema: { ...(findCyclesDescriptor.outputSchema as Record<string, unknown>), required: ['cycles'] } });
    expect((await toolContractFailures(output, findCyclesContractCases)).map((failure) => failure.code)).toContain('descriptor-changed');
  });

  it('pins the descriptor of version 1.0.0 apart from the tool, so a change to the tool\'s own descriptor shows', () => {
    expect(findCyclesContractCases.descriptor).toEqual(findCyclesDescriptor);
  });

  it('rejects an output whose cycle has an empty node or edge reference, or no nodes', () => {
    const contract = parseToolDescriptor(findCyclesContractCases.descriptor);
    if (!contract.ok) throw new Error('descriptor');
    const node = { sourceId: 's', entityType: 't', stableId: 'a' };
    const edge = { form: 'stored' as const, sourceId: 's', type: 'k', from: 't', to: 't', stableId: 'e1' };
    const result = (cycle: Record<string, unknown>): ToolResult => ({ status: 'ok', output: { cycles: [cycle], cycleCount: { quality: 'exact', value: 1, scope: 'input' } }, citations: [{ kind: 'element', ref: edge }, { kind: 'coverage', key: 'analysis-input' }], coverage: ring.coverage });
    expect(checkToolResult(contract.value, result({ length: 1, nodes: [node], edges: [edge] }))).toEqual([]);
    for (const cycle of [{ length: 1, nodes: [{}], edges: [edge] }, { length: 1, nodes: [node], edges: [{}] }, { length: 1, nodes: [], edges: [edge] }, { length: 1, nodes: [node], edges: [] }]) {
      expect(checkToolResult(contract.value, result(cycle)).length).toBeGreaterThan(0);
    }
  });

  it('returns the finished result unchanged when the signal aborts just as the run resolves', async () => {
    const baseline = await resultOf(createFindCyclesTool({ runner: runnerOf(), projection: () => ring }));
    expect(baseline.status).toBe('ok');
    const controller = new AbortController();
    const inner = runnerOf();
    const runner: AnalysisRunner = { run: (request) => inner.run(request).then((result) => { controller.abort(); return result; }) };
    expect(await resultOf(createFindCyclesTool({ runner, projection: () => ring, signal: controller.signal }))).toEqual(baseline);
    expect(controller.signal.aborted).toBe(true);
  });

  it('is refused with cancelled when the signal aborts before the run finishes', async () => {
    const controller = new AbortController();
    const inner = runnerOf();
    const runner: AnalysisRunner = { run: (request) => { controller.abort(); return inner.run(request); } };
    expect(await resultOf(createFindCyclesTool({ runner, projection: () => ring, signal: controller.signal }))).toEqual({ status: 'refused', code: 'cancelled' });
  });

  it('keeps its file free of the framework and of the environment', () => {
    const source = readFileSync(new URL('./find-cycles-tool.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/deepagents|langchain|langsmith|process\.env|import\.meta\.env/i);
  });
});
