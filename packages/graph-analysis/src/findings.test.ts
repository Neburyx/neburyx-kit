import type { Finding } from '@neburyx-kit/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisFaultError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner } from './runner.ts';
import { buildProjection, elementRef, node, storedEdge, TEST_EDGE_TYPE, TEST_NODE_TYPE, TEST_SOURCE } from './testing/projections.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const via = {
  ref: { form: 'via' as const, sourceId: TEST_SOURCE, intermediary: elementRef('t'), firstLeg: { form: 'stored' as const, sourceId: TEST_SOURCE, type: 'leg-one', from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId: 'l1' }, secondLeg: { form: 'stored' as const, sourceId: TEST_SOURCE, type: 'leg-two', from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId: 'l2' } },
  from: elementRef('a'),
  to: elementRef('b'),
  direction: 'directed' as const,
};
const derived = { ref: { form: 'derived' as const, sourceId: TEST_SOURCE, ruleId: 'rule', ruleVersion: 1, from: elementRef('a'), to: elementRef('b'), supporting: [{ form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId: 'support' }] }, from: elementRef('a'), to: elementRef('b'), direction: 'directed' as const };
const member = { form: 'stored' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: TEST_NODE_TYPE, to: TEST_NODE_TYPE, stableId: 'm1' };
const aggregate = {
  ref: { form: 'aggregate' as const, sourceId: TEST_SOURCE, type: TEST_EDGE_TYPE, from: elementRef('a'), to: elementRef('b') },
  from: elementRef('a'),
  to: elementRef('b'),
  direction: 'directed' as const,
  memberCount: { quality: 'exact' as const, value: 1, scope: 'members' },
  memberData: 'complete' as const,
  members: [{ ref: member }],
};
const projection = buildProjection({ nodes: [node('a'), node('b')], edges: [storedEdge('e1', 'a', 'b'), via, derived, aggregate] });

const cite = (evidence: Finding['evidence'], counts: Finding['counts'] = []): Finding => ({ payload: {}, evidence, counts });
const runWith = (finding: Finding) => createAnalysisRunner({ registry: createAlgorithmRegistry([{ ...degreeSample, run: async () => ({ findings: [finding] }) }]) }).run({ algorithm: 'sample_degree', version: '1.0.0', projection });
const code = async (finding: Finding): Promise<unknown> => runWith(finding).then(() => undefined, (error: unknown) => (error instanceof AnalysisFaultError ? { code: error.code, path: error.path } : error));

describe('the evidence of a finding', () => {
  it('accepts an edge, a via link, a leg of it, a derived edge, its supporting reference, an aggregate and a listed member', async () => {
    const refs = [storedEdge('e1', 'a', 'b').ref, via.ref, via.ref.firstLeg, via.ref.secondLeg, derived.ref, derived.ref.supporting[0], aggregate.ref, member];
    for (const ref of refs) if (ref !== undefined) expect((await runWith(cite([ref]))).findings).toHaveLength(1);
  });

  it('refuses no evidence and a reference the input does not hold', async () => {
    expect(await code(cite([]))).toEqual({ code: 'finding-evidence', path: 'findings.0.evidence' });
    expect(await code(cite([{ ...member, stableId: 'other' }]))).toEqual({ code: 'finding-evidence', path: 'findings.0.evidence.0' });
  });

  it('matches a reference whatever order its keys were written in', async () => {
    const shuffled = { stableId: 'e1', to: TEST_NODE_TYPE, from: TEST_NODE_TYPE, type: TEST_EDGE_TYPE, sourceId: TEST_SOURCE, form: 'stored' as const };
    expect((await runWith(cite([shuffled]))).findings).toHaveLength(1);
  });
});

describe('the elements a payload names', () => {
  const ref = storedEdge('e1', 'a', 'b').ref;
  const naming = (payload: Finding['payload']): Finding => ({ payload, evidence: [ref], counts: [] });
  it('accepts a node and a link intermediary of the input, wherever they sit in the payload', async () => {
    expect((await runWith(naming({ node: elementRef('a'), counterparts: [elementRef('b'), elementRef('t')], deep: { list: [{ at: elementRef('a') }] } }))).findings).toHaveLength(1);
  });

  it('refuses an element the input does not hold, with its path', async () => {
    expect(await code(naming({ counterparts: [elementRef('a'), elementRef('unread')] }))).toEqual({ code: 'finding-payload', path: 'findings.0.payload.counterparts.1' });
    expect(await code(naming({ node: { ...elementRef('a'), sourceId: 'other' } }))).toEqual({ code: 'finding-payload', path: 'findings.0.payload.node' });
  });

  it('leaves alone an object that is not exactly an element reference', async () => {
    expect((await runWith(naming({ partial: { sourceId: TEST_SOURCE, stableId: 'unread' }, extra: { ...elementRef('unread'), note: 'x' } }))).findings).toHaveLength(1);
  });
});

describe('the counts of a finding', () => {
  const ref = storedEdge('e1', 'a', 'b').ref;
  it('refuses an exact count of the source total and accepts it as a lower bound or within the input', async () => {
    expect(await code(cite([ref], [{ name: 'total', count: { quality: 'exact', value: 3, scope: 'source-total' } }]))).toEqual({ code: 'finding-count-scope', path: 'findings.0.counts.0' });
    expect((await runWith(cite([ref], [{ name: 'total', count: { quality: 'lowerBound', value: 3, scope: 'source-total' } }]))).findings).toHaveLength(1);
    expect((await runWith(cite([ref], [{ name: 'within', count: { quality: 'exact', value: 3, scope: 'input' } }]))).findings).toHaveLength(1);
  });
});
