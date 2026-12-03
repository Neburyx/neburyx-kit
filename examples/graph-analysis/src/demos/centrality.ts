import type { CentralityAnswer, CentralityRow } from '@neburyx-kit/graph-fixtures';
import { centralityCases, generate } from '@neburyx-kit/graph-fixtures';
import type { Check, Demo, Outcome } from '../outcome.ts';
import { listOf, stableIdOf } from '../refs.ts';

const CASES = ['centrality-ring', 'centrality-star', 'centrality-chain'] as const;
const ALGORITHMS = { degree: 'degree_centrality', betweenness: 'betweenness_centrality', pagerank: 'pagerank' } as const;
/** The bound the library's own tests use for a score against a stated one. */
const SCORE_BOUND = 1e-12;
const SUM_BOUND_PER_NODE = 5e-13;
/** Whether a PageRank run allowed one iteration has converged, by the case: a ring starts at its stationary scores, a star does not. */
const ONE_ITERATION_CONVERGES: Readonly<Record<string, boolean>> = { 'centrality-ring': true, 'centrality-star': false };
const BUCKETS = ['in', 'out', 'undirected', 'total'] as const;

const asRecord = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {});
const asNumber = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN);
/** A degree bucket is a count label; it is the stated number only when it is exact. */
const exactValue = (label: unknown): number => {
  const held = asRecord(label);
  return held['quality'] === 'exact' ? asNumber(held['value']) : Number.NaN;
};

function rowChecks(answer: CentralityAnswer, ranking: readonly unknown[]): Check[] {
  const rows = ranking.map(asRecord);
  const stated: readonly CentralityRow[] = answer.rows;
  const orderOk = JSON.stringify(rows.map((row) => stableIdOf(row['node']))) === JSON.stringify(stated.map((row) => row.node));
  const checks: Check[] = [{ label: 'the node order is the stated order', ok: orderOk }];
  if (answer.measure === 'degree') {
    const same = rows.length === stated.length && rows.every((row, index) => asNumber(row['score']) === stated[index]?.score && BUCKETS.every((bucket) => stated[index]?.[bucket] === undefined || exactValue(row[bucket]) === stated[index]?.[bucket]));
    checks.push({ label: 'degree scores and buckets are the stated ones', ok: same });
  } else {
    const close = rows.length === stated.length && rows.every((row, index) => Math.abs(asNumber(row['score']) - (stated[index]?.score ?? Number.NaN)) < SCORE_BOUND);
    checks.push({ label: `scores are within ${SCORE_BOUND} of the stated ones`, ok: close });
  }
  return checks;
}

export const centralityDemo: Demo = {
  name: 'centrality',
  run: async (runner, seed) => {
    const cases = generate(seed, centralityCases).cases.filter((entry) => (CASES as readonly string[]).includes(entry.name));
    const outcomes: Outcome[] = [];
    const notes: string[] = [];
    for (const fixture of cases) {
      const answers = fixture.expected.centrality ?? [];
      for (const measure of ['degree', 'betweenness', 'pagerank'] as const) {
        if (!answers.some((answer) => answer.measure === measure)) notes.push(`${fixture.name}: no stated ${measure} answer, so ${ALGORITHMS[measure]} is not run on it`);
      }
      for (const answer of answers) {
        const request = { algorithm: ALGORITHMS[answer.measure], version: '1.0.0', settings: answer.settings, projection: fixture.projection };
        const result = await runner.run(request);
        const payload = asRecord(result.findings[0]?.payload);
        const ranking = listOf(payload, 'ranking');
        const checks = [...rowChecks(answer, ranking), { label: 'the run is complete', ok: result.completion.status === 'complete' }];
        const known = [`ranking by node: ${answer.rows.map((row) => `${row.node} ${row.score}`).join(', ')}`];
        if (answer.measure === 'pagerank') {
          const total = ranking.reduce<number>((sum, row) => sum + asNumber(asRecord(row)['score']), 0);
          checks.push({ label: `the scores sum to 1 within ${ranking.length} × ${SUM_BOUND_PER_NODE}`, ok: Math.abs(total - 1) <= ranking.length * SUM_BOUND_PER_NODE });
          known.push(`the scores sum to 1 within ${ranking.length} × ${SUM_BOUND_PER_NODE}`);
          const expectation = answer.settings['maxIterations'] === 1 ? ONE_ITERATION_CONVERGES[fixture.name] : undefined;
          if (expectation !== undefined) {
            known.push(`with one iteration allowed: iterations 1, converged ${expectation}`);
            checks.push({ label: `with one iteration allowed, converged is ${expectation} after 1 iteration`, ok: payload['converged'] === expectation && payload['iterations'] === 1 });
          }
        }
        outcomes.push({ title: `${answer.measure} on ${fixture.name} (${JSON.stringify(answer.settings)})`, request, result, known, checks });
      }
    }
    return { outcomes, notes };
  },
};
