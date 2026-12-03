import { checkAnalysisResult, parseAnalysisResult, type AnalysisResult, type Projection } from '@neburyx-kit/contracts';
import { defaultCases, generate } from '@neburyx-kit/graph-fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { CooperativeAlgorithm } from './algorithm.ts';
import { betweennessCentrality } from './betweenness.ts';
import { degreeCentrality } from './degree.ts';
import { pagerank } from './pagerank.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { createAnalysisRunner, serializeAnalysisResult } from './runner.ts';
import { storedEdge } from './testing/projections.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ALGORITHMS: readonly CooperativeAlgorithm[] = [degreeCentrality, betweennessCentrality, pagerank];
const cases = generate(1, defaultCases).cases;
const caseNamed = (name: string) => {
  const found = cases.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`the generator has no case ${name}`);
  return found;
};
const run = (algorithm: CooperativeAlgorithm, projection: Projection): Promise<AnalysisResult> =>
  createAnalysisRunner({ registry: createAlgorithmRegistry([algorithm]), clock: () => 0 }).run({ algorithm: algorithm.name, version: '1.0.0', projection, settings: {}, limits: {} });
const skipOf = (result: AnalysisResult, code: string) => result.skipped.find((entry) => entry.code === code);
const exact = (value: number) => ({ quality: 'exact', value, scope: 'input' });
const countOf = (result: AnalysisResult, name: string) => result.findings[0]?.counts.find((entry) => entry.name === name)?.count;

const results = async (algorithm: CooperativeAlgorithm, name: string) => run(algorithm, caseNamed(name).projection);

describe.each(ALGORITHMS)('$name on inputs that are partial, incomplete or masked', (algorithm) => {
  it.each(['intermediary-leg-missing', 'intermediary-leg-masked', 'intermediary-leg-unauthorized', 'intermediary-page-partial'])('gives no finding for %s, which holds no edge, and counts its incomplete link', async (name) => {
    const fixture = caseNamed(name);
    const result = await run(algorithm, fixture.projection);
    expect(result.findings).toEqual([]);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(skipOf(result, 'incomplete-link')?.count).toEqual(exact(fixture.expected.skipped?.total ?? Number.NaN));
  });

  it('ranks intermediary-combined as it ranks the same projection without its incomplete-link records, and counts the skips', async () => {
    const fixture = caseNamed('intermediary-combined');
    const original = await run(algorithm, fixture.projection);
    const stripped = await run(algorithm, { ...fixture.projection, incompleteLinks: [] });
    expect(original.findings).toHaveLength(1);
    expect(original.findings).toEqual(stripped.findings);
    expect(skipOf(original, 'incomplete-link')?.count).toEqual(exact(fixture.expected.skipped?.total ?? Number.NaN));
    expect(skipOf(stripped, 'incomplete-link')).toBeUndefined();
  });

  it('counts one edge for intermediary-complete and cites the link with all three of its references, over a physical retrieved coverage of two', async () => {
    const result = await results(algorithm, 'intermediary-complete');
    expect(countOf(result, 'edges')).toEqual(exact(1));
    expect(result.input.retrieved).toEqual({ quality: 'exact', value: 2, scope: 'input' });
    const reference = result.findings[0]?.evidence[0];
    expect(result.findings[0]?.evidence).toHaveLength(1);
    expect(reference).toMatchObject({ form: 'via' });
    expect(reference && 'intermediary' in reference && 'firstLeg' in reference && 'secondLeg' in reference).toBe(true);
  });

  it('ranks the aggregates case as the same topology with one plain edge per aggregate, cites each aggregate and keeps the physical coverage quality', async () => {
    const fixture = caseNamed('aggregates');
    const plain: Projection = { ...fixture.projection, edges: fixture.projection.edges.map((edge, index) => ({ ...storedEdge(`plain-${index}`, 'x', 'y', { direction: edge.direction }), from: edge.from, to: edge.to })) };
    const result = await run(algorithm, fixture.projection);
    const flat = await run(algorithm, plain);
    expect(result.findings[0]?.payload).toEqual(flat.findings[0]?.payload);
    expect(countOf(result, 'edges')).toEqual(exact(fixture.projection.edges.length));
    expect(result.findings[0]?.evidence.map((ref) => JSON.stringify(ref)).sort()).toEqual(fixture.projection.edges.map((edge) => JSON.stringify(edge.ref)).sort());
    expect(result.input.retrieved.quality).toBe(fixture.projection.coverage.retrieved.quality);
    expect(result.completion).toEqual({ status: 'complete' });
    expect(skipOf(result, 'member-data-unavailable')).toBeUndefined();
  });

  it('asks for no member data and declares no path-length or cycle use', () => {
    expect(algorithm.needsMemberData).toBeUndefined();
    expect('usesPathLength' in algorithm || 'usesCycles' in algorithm).toBe(false);
  });

  it('reports the partial-page coverage with scope input, its values and qualities kept, and no source-total count', async () => {
    const fixture = caseNamed('partial-page');
    const result = await run(algorithm, fixture.projection);
    const { coverage } = fixture.projection;
    expect(result.input.scope).toBe('input');
    expect(result.input.retrieved).toEqual({ ...coverage.retrieved, scope: 'input' });
    expect(result.input.notRetrieved).toEqual(coverage.notRetrieved);
    expect(result.input.uncounted).toBe(coverage.uncounted);
    expect(JSON.stringify(result.findings)).not.toContain('source-total');
  });

  it('gives the same findings for masked-values as for the projection with its masked and unavailable values removed, and skips no value', async () => {
    const fixture = caseNamed('masked-values');
    const bare: Projection = { ...fixture.projection, nodes: fixture.projection.nodes.map((item) => ({ ...item, values: [] })), edges: fixture.projection.edges.map((edge) => ({ ...edge, values: [] })) };
    const result = await run(algorithm, fixture.projection);
    expect(result.findings).toEqual((await run(algorithm, bare)).findings);
    expect(skipOf(result, 'masked-value')).toBeUndefined();
    expect(skipOf(result, 'unavailable-value')).toBeUndefined();
  });

  it.each(['aggregates', 'partial-page', 'intermediary-combined', 'intermediary-complete', 'masked-values', 'intermediary-leg-missing'])('gives a result for %s that parses, passes the semantic check and serializes to the same bytes twice', async (name) => {
    const result = await results(algorithm, name);
    const parsed = parseAnalysisResult(result);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(checkAnalysisResult(parsed.value)).toEqual([]);
    expect(serializeAnalysisResult(result)).toBe(serializeAnalysisResult(await results(algorithm, name)));
  });
});
