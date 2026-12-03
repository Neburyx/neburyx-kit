import type { Finding } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { CooperativeAlgorithm } from './algorithm.ts';
import { ContractFailure, runAlgorithmContract, type ContractSubject } from './testing/index.ts';
import { degreeSample, sharedValueSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const failure = async (subject: ContractSubject): Promise<ContractFailure> => {
  try {
    await runAlgorithmContract(subject);
  } catch (error) {
    if (error instanceof ContractFailure) return error;
    throw error;
  }
  throw new Error('the suite passed a subject that breaks the contract');
};

const base = { settings: { minDegree: 1 } };
const withRun = (run: CooperativeAlgorithm['run']): CooperativeAlgorithm => ({ ...degreeSample, run });

/** Groups nodes by the raw state of a value, so that masked ones look equal, and counts no skip. */
const scoresMasked: CooperativeAlgorithm = {
  ...sharedValueSample,
  run: async ({ nodes, edges }, settings, context) => {
    const key = typeof settings['key'] === 'string' ? settings['key'] : '';
    const groups = new Map<string, string[]>();
    for (const node of nodes) {
      await context.checkpoint();
      context.step();
      const raw = node.values.find((value) => value.key === key);
      if (raw !== undefined) groups.set(raw.state, [...(groups.get(raw.state) ?? []), node.ref.stableId]);
    }
    const first = edges[0];
    const findings: Finding[] = first === undefined ? [] : [...groups.values()].filter((members) => members.length > 1).map((members) => ({ payload: { members }, evidence: [first.ref], counts: [] }));
    return { findings };
  },
};

describe('the contract suite on a subject that breaks the contract', () => {
  it('fails an algorithm that scores masked values, naming the case', async () => {
    const found = await failure({ algorithm: scoresMasked, settings: { key: 'k' }, valueKey: 'k' });
    expect(found.assertion).toBe('masked-and-unavailable-values');
    expect(found.message).toMatch(/contract case "masked-and-unavailable-values"/);
  });

  it('fails an algorithm that cites a reference the input lacks', async () => {
    const lying = withRun(async ({ edges }, _settings, context) => {
      await context.checkpoint();
      context.step();
      const edge = edges[0];
      return { findings: edge === undefined ? [] : [{ payload: {}, evidence: [{ ...edge.ref, stableId: 'invented' } as never], counts: [] }] };
    });
    const found = await failure({ algorithm: lying, ...base });
    expect(found.assertion).toBe('result-is-valid');
    expect(found.message).toMatch(/finding-evidence/);
  });

  it('fails an algorithm that ignores maxSteps', async () => {
    const found = await failure({ algorithm: withRun(async (_input, _settings, context) => (await context.checkpoint(), { findings: [] })), ...base });
    expect(found.assertion).toBe('limit-steps');
    expect(found.message).toMatch(/complete past limit-steps/);
  });

  it('fails an algorithm that ignores its signal and deadline', async () => {
    const found = await failure({ algorithm: withRun(async (_input, _settings, context) => (context.step(), { findings: [] })), ...base });
    expect(found.assertion).toBe('limit-steps');
    const stepper = withRun(async ({ nodes }, _settings, context) => {
      for (const [index] of nodes.entries()) if (!context.step()) return { findings: [], notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: nodes.length - index, scope: 'input' } }] };
      return { findings: [] };
    });
    const unstoppable = await failure({ algorithm: stepper, ...base });
    expect(unstoppable.assertion).toBe('cancellation-after-the-algorithm-started');
    expect(unstoppable.message).toMatch(/call checkpoint between batches/);
  });

  it('fails an algorithm whose result is not the same twice', async () => {
    let calls = 0;
    const drifting = withRun(async (input, settings, context) => {
      const output = await degreeSample.run(input, settings, context);
      calls += 1;
      return { findings: output.findings.map((finding) => ({ ...finding, payload: { ...finding.payload, call: calls } })), ...(output.notDone === undefined ? {} : { notDone: output.notDone }) };
    });
    const found = await failure({ algorithm: drifting, ...base });
    expect(found.assertion).toBe('same-input-same-result');
  });

  it('reports a subject whose settings do not fit its algorithm as wrongly declared, not as passing', async () => {
    const found = await failure({ algorithm: degreeSample, settings: { minDegree: 'many' } });
    expect(found.assertion).toBe('subject-declaration');
    expect(found.message).toMatch(/wrongly declared/);
  });

  it('reports a limit the subject declares but the algorithm does not use', async () => {
    const cycles = await failure({ algorithm: degreeSample, ...base, usesCycles: true });
    expect(cycles.assertion).toBe('subject-declaration');
    expect(cycles.message).toMatch(/wrongly declared/);
    const path = await failure({ algorithm: degreeSample, ...base, usesPathLength: true });
    expect(path.assertion).toBe('subject-declaration');
    expect(path.message).toMatch(/wrongly declared/);
  });
});
