import { fakeModel } from '@langchain/core/testing';
import { checkToolResult, parseToolDescriptor, parseToolResult, type Projection, type ToolResult } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { createAlgorithmRegistry, createAnalysisRunner, sharedIdentifiers, type AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { buildProjection, elementRef, storedEdge } from '@neburyx-kit/graph-analysis/testing';
import { describe, expect, it, vi } from 'vitest';
import { SharedIdentifiersToolError, createCheckedAnswer, createSharedIdentifiersTool, createToolSet, runAgent, type SharedIdentifiersProjection, type SharedIdentifiersToolOptions, type ToolImplementation } from './index.ts';
import { toolContractFailures, sharedIdentifiersContractCases } from './testing/index.ts';
import { answerOffer, baseOptions, controlOf } from '../test-support/loop-fixtures.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const registry = createAlgorithmRegistry([sharedIdentifiers]);
const roles = { actorRole: 'actor', identifierRole: 'identifier', valueKey: 'value' };
const generated: Projection = (() => {
  const found = generate(42, defaultCases).cases.find((fixture) => fixture.name === 'shared-identifiers');
  if (found === undefined) throw new Error('the generator has no shared-identifiers case');
  return found.projection;
})();
const actor = (id: string) => ({ ref: elementRef(id), role: 'actor', values: [] });
const identifier = (id: string, values: Projection['nodes'][number]['values'] = []) => ({ ref: elementRef(id), role: 'identifier', values });
const small = buildProjection({
  nodes: [...['a1', 'a2', 'a3', 'a4', 'a5'].map(actor), identifier('i1', [{ key: 'value', state: 'present', dataClass: 'text', text: 'x' }]), identifier('i2', [{ key: 'value', state: 'present', dataClass: 'text', text: 'y' }]), identifier('i3', [{ key: 'value', state: 'present', dataClass: 'text', text: 'y' }]), identifier('i4', [{ key: 'value', state: 'present', dataClass: 'text', text: 'z' }])],
  edges: [storedEdge('e1', 'a1', 'i1'), storedEdge('e2', 'a2', 'i1'), storedEdge('e3', 'a3', 'i2'), storedEdge('e4', 'a1', 'i3'), storedEdge('e5', 'a4', 'i4'), storedEdge('e6', 'a5', 'i4')],
});
const control = controlOf();

/** The runner with a hook on its progress, so a test can act after the algorithm has begun. */
function watched(real: AnalysisRunner, watch: ((steps: number) => void) | undefined): AnalysisRunner {
  return watch === undefined ? real : { run: (request) => real.run({ ...request, onProgress: ({ steps }) => watch(steps) }) };
}

interface Setup {
  readonly tool: ToolImplementation;
  readonly asked: unknown[];
}
function toolOf(overrides: Partial<SharedIdentifiersToolOptions> & { projection?: unknown } = {}, clock?: () => number, watch?: (steps: number) => void): Setup {
  const asked: unknown[] = [];
  const { projection, ...rest } = overrides;
  const tool = createSharedIdentifiersTool({
    runner: watched(createAnalysisRunner({ registry, ...(clock === undefined ? {} : { clock }) }), watch),
    project: (args): Promise<SharedIdentifiersProjection> => {
      asked.push(args);
      return Promise.resolve({ ok: true, projection: projection ?? generated });
    },
    roles,
    ...rest,
  });
  return { tool, asked };
}
const resultOf = async (tool: ToolImplementation, args: Record<string, unknown> = {}): Promise<ToolResult> => {
  const result = parseToolResult(await tool.run(args, control));
  if (!result.ok) throw new Error('the tool gave a result that is not a contract result');
  return result.value;
};
const descriptorOfTool = (tool: ToolImplementation) => {
  const parsed = parseToolDescriptor(tool.descriptor);
  if (!parsed.ok) throw new Error('descriptor');
  return parsed.value;
};
const groupsOf = (result: ToolResult): { basis: unknown }[] => (result.status === 'ok' || result.status === 'partial' ? (Array.isArray(result.output['groups']) ? result.output['groups'] : []).map((group) => ({ basis: typeof group === 'object' && group !== null && !Array.isArray(group) ? group['basis'] : undefined })) : []);
const clean = (tool: ToolImplementation, result: ToolResult): void => {
  if (result.status === 'ok' || result.status === 'partial') expect(checkToolResult(descriptorOfTool(tool), result)).toEqual([]);
};

describe('the options', () => {
  it.each([
    ['an empty actor role', { roles: { ...roles, actorRole: '' } }],
    ['an empty identifier role', { roles: { ...roles, identifierRole: '' } }],
    ['an empty value key', { roles: { ...roles, valueKey: '' } }],
    ['a limit above its ceiling', { limits: { maxSteps: 50_000_001 } }],
    ['a limit that is not a whole number', { limits: { maxSteps: 1.5 } }],
    ['a limit that is not named', { limits: { maxWidgets: 3 } }],
    ['a limit above the ceiling of the runner', { limits: { maxSteps: 500 }, runnerLimits: { defaults: { maxSteps: 50 }, ceilings: { maxSteps: 100 } } }],
  ])('refuse %s when the tool is made', (_name, options) => {
    expect(() => toolOf(options)).toThrow(SharedIdentifiersToolError);
    try {
      toolOf(options);
    } catch (error) {
      expect(error).toMatchObject({ code: 'invalid-options' });
    }
  });
});

describe('the tool and its contract', () => {
  it('passes the contract cases, and has the descriptor of an analysis tool of medium cost with a closed input', async () => {
    const { tool } = toolOf();
    expect(await toolContractFailures(tool, sharedIdentifiersContractCases)).toEqual([]);
    expect(descriptorOfTool(tool)).toMatchObject({ name: 'shared_identifiers', version: '1.0.0', kind: 'analysis', costClass: 'medium', inputSchema: { additionalProperties: false } });
  });

  it('refuses extra keys, an unknown basis and a non-object before the tool runs', async () => {
    const { tool, asked } = toolOf();
    const set = createToolSet();
    set.addStarter(tool);
    for (const args of [{ roles: {} }, { query: 'x' }, { limits: {} }, { basis: 'other' }, 'text' as unknown as Record<string, unknown>]) {
      const text = await set.dispatch({ callId: 'c', name: 'shared_identifiers', args }, controlOf());
      expect(JSON.parse(text)).toEqual({ status: 'failed', code: 'invalid-arguments' });
    }
    expect(asked).toEqual([]);
  });
});

describe('the result', () => {
  it('lists the groups of the basis asked for, citing each edge once, with the input coverage', async () => {
    const { tool, asked } = toolOf();
    const both = await resultOf(tool);
    const nodeOnly = await resultOf(tool, { basis: 'node' });
    const valueOnly = await resultOf(tool, { basis: 'value' });
    expect(asked).toEqual([{ basis: 'both' }, { basis: 'node' }, { basis: 'value' }]);
    expect(groupsOf(both).map((group) => group.basis)).toEqual(['node', 'value']);
    expect(groupsOf(nodeOnly).map((group) => group.basis)).toEqual(['node']);
    expect(groupsOf(valueOnly).map((group) => group.basis)).toEqual(['value']);
    for (const result of [both, nodeOnly, valueOnly]) {
      expect(result.status).toBe('ok');
      clean(tool, result);
      if (result.status !== 'ok') continue;
      expect(result.coverage?.scope).toBe('input');
      const keys = result.citations.map((citation) => JSON.stringify(citation));
      expect(new Set(keys).size).toBe(keys.length);
      expect(result.citations.every((citation) => citation.kind === 'element')).toBe(true);
    }
    expect(both.status === 'ok' && both.output['valueKeyConfigured']).toBe(true);
    const nodeCitations = nodeOnly.status === 'ok' ? nodeOnly.citations.length : 0;
    const valueCitations = valueOnly.status === 'ok' ? valueOnly.citations.length : 0;
    expect(both.status === 'ok' ? both.citations.length : 0).toBe(nodeCitations + valueCitations);
  });

  it('reads no value for the node basis', async () => {
    const { tool } = toolOf({ projection: small });
    const result = await resultOf(tool, { basis: 'node' });
    expect(result.status === 'ok' && result.output['skipped']).toEqual([]);
  });

  it('gives no group and the coverage citation for the value basis when no value key is set', async () => {
    const { tool } = toolOf({ roles: { actorRole: 'actor', identifierRole: 'identifier' } });
    const result = await resultOf(tool, { basis: 'value' });
    expect(result.status).toBe('ok');
    expect(groupsOf(result)).toEqual([]);
    expect(result.status === 'ok' && result.output['valueKeyConfigured']).toBe(false);
    expect(result.status === 'ok' && result.citations).toEqual([{ kind: 'coverage', key: 'shared_identifiers.input' }]);
    clean(tool, result);
  });
});

describe('a run that stops', () => {
  it('is partial with what was left out, the groups so far and their citations', async () => {
    const { tool } = toolOf({ projection: small, limits: { maxSteps: 11 } });
    const result = await resultOf(tool, { basis: 'node' });
    expect(result.status).toBe('partial');
    expect(result.status === 'partial' && result.omitted).toEqual([{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }]);
    expect(groupsOf(result)).toHaveLength(1);
    expect(result.status === 'partial' && result.citations.every((citation) => citation.kind === 'element')).toBe(true);
    clean(tool, result);
  });

  it('is partial with no group and the coverage citation when the value basis stops after the node groups', async () => {
    const { tool } = toolOf({ projection: small, limits: { maxSteps: 16 } });
    const result = await resultOf(tool, { basis: 'value' });
    expect(result.status).toBe('partial');
    expect(groupsOf(result)).toEqual([]);
    expect(result.status === 'partial' && result.citations).toEqual([{ kind: 'coverage', key: 'shared_identifiers.input' }]);
    clean(tool, result);
  });

  it('is refused with the limit when it stopped before any group', async () => {
    const { tool } = toolOf({ projection: small, limits: { maxSteps: 3 } });
    expect(await resultOf(tool)).toEqual({ status: 'refused', code: 'limit-steps' });
  });

  it('is refused with deadline when the injected clock passes it after the algorithm has begun', async () => {
    let now = 0;
    const { tool } = toolOf({ projection: small }, () => now, (steps) => { if (steps >= 2) now = 60_000; });
    expect(await resultOf(tool)).toEqual({ status: 'refused', code: 'deadline' });
  });

  it('is refused with cancelled when the host signal aborts after the algorithm has begun', async () => {
    const controller = new AbortController();
    const { tool } = toolOf({ projection: small, signal: controller.signal }, undefined, (steps) => { if (steps >= 2) controller.abort(); });
    expect(await resultOf(tool)).toEqual({ status: 'refused', code: 'cancelled' });
  });

  it('returns the finished result unchanged when the host signal aborts just as the run resolves', async () => {
    const baseline = await resultOf(toolOf({ projection: small }).tool);
    expect(baseline.status).toBe('ok');
    const controller = new AbortController();
    const inner = createAnalysisRunner({ registry });
    const runner: AnalysisRunner = { run: (request) => inner.run(request).then((result) => { controller.abort(); return result; }) };
    expect(await resultOf(toolOf({ projection: small, runner, signal: controller.signal }).tool)).toEqual(baseline);
    expect(controller.signal.aborted).toBe(true);
  });
});

describe('the projection', () => {
  it('is failed with projection-refused when the host refuses, whatever its code', async () => {
    const { tool } = toolOf({ project: () => Promise.resolve({ ok: false, code: 'anything-at-all' }) });
    expect(await resultOf(tool)).toEqual({ status: 'failed', code: 'projection-refused' });
  });

  it('is failed with invalid-projection when it fails the runner check', async () => {
    const { tool } = toolOf({ projection: { nodes: 'x' } });
    expect(await resultOf(tool)).toEqual({ status: 'failed', code: 'invalid-projection' });
  });

  it('throws what the host throws as it was', async () => {
    const fault = new Error('host fault');
    const { tool } = toolOf({ project: () => Promise.reject(fault) });
    await expect(tool.run({}, control)).rejects.toBe(fault);
  });
});

describe('in the tool set', () => {
  it('is omitted or aliased beside a host tool of the same name, and is dropped on request', () => {
    const { tool } = toolOf();
    const hostTool = toolOf().tool;
    const omitted = createToolSet();
    omitted.addHost(hostTool);
    omitted.addStarter(tool);
    expect(omitted.offers().map((offer) => offer.name)).toEqual(['shared_identifiers']);
    const aliased = createToolSet();
    aliased.addHost(hostTool);
    aliased.addStarter(tool, { onCollision: 'alias' });
    expect(aliased.offers().map((offer) => offer.name)).toEqual(['shared_identifiers', 'shared_identifiers_starter']);
    const dropped = createToolSet();
    dropped.addStarter(tool);
    expect(dropped.drop('shared_identifiers').ok).toBe(true);
    expect(dropped.offers()).toEqual([]);
  });

  it('can be replaced by a tool that keeps its contract, and not by one that changes the output schema', async () => {
    const { tool } = toolOf();
    const set = createToolSet();
    set.addStarter(tool);
    const same: ToolImplementation = { ...tool, run: () => Promise.resolve({ status: 'refused', code: 'replaced' }) };
    expect(set.replace('shared_identifiers', same).ok).toBe(true);
    expect(await toolContractFailures(same, sharedIdentifiersContractCases)).toEqual([]);
    const changedDescriptor = { ...descriptorOfTool(tool), outputSchema: { type: 'object', properties: {}, additionalProperties: false } };
    const result = createToolSet();
    result.addStarter(tool);
    const refused = result.replace('shared_identifiers', { ...tool, descriptor: changedDescriptor });
    expect(!refused.ok && refused.issues.map((issue) => issue.code)).toContain('schema-changed');
  });

  it('runs in a turn: the model reads the rendered result and the turn ends as an answer through the final tool', async () => {
    const { tool } = toolOf();
    const set = createToolSet();
    set.addStarter(tool);
    const answer = createCheckedAnswer(() => Promise.resolve({ accepted: true, value: 'checked' }));
    const heard: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'shared_identifiers', args: {} }])
      .respondWithTools([{ name: 'answer', args: { text: 'checked' } }]);
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: async (asked, control) => {
        if (asked.name === 'answer') return answer.handle(asked, control);
        const text = await set.dispatch(asked, control);
        heard.push(text);
        return text;
      } });
    expect(run.end).toBe('answered');
    expect(answer.value()).toBe('checked');
    expect(heard[0]).toContain('groups');
  });
});
