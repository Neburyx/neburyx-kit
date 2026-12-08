import type { AnalysisRequest, AnalysisRunner } from '@neburyx-kit/graph-analysis';
import type { Demo, Outcome } from '../outcome.ts';
import { edgeOf, projectionOf } from '../built.ts';
import { sorted, stableIdOf, stableIds } from '../refs.ts';

/** `h` has four directed edges into it from four different nodes and one out; two other nodes are joined by one directed edge. */
const FAN_NODES = ['h', 's1', 's2', 's3', 's4', 'o1', 'x', 'y'];
const FAN_EDGES = [edgeOf('f1', 's1', 'h'), edgeOf('f2', 's2', 'h'), edgeOf('f3', 's3', 'h'), edgeOf('f4', 's4', 'h'), edgeOf('f5', 'h', 'o1'), edgeOf('f6', 'x', 'y')];

/** The same node with a time on every edge into it: three inside the window of March 2031 and one in April. */
const WINDOW = { windowStart: '2031-03-01T00:00:00Z', windowEnd: '2031-03-31T23:59:59Z' } as const;
const TIMED_NODES = ['h', 's1', 's2', 's3', 's4'];
const TIMED_EDGES = [
  edgeOf('w1', 's1', 'h', { observedAt: '2031-03-02T08:00:00Z' }),
  edgeOf('w2', 's2', 'h', { observedAt: '2031-03-10T08:00:00Z' }),
  edgeOf('w3', 's3', 'h', { observedAt: '2031-03-20T08:00:00Z' }),
  edgeOf('w4', 's4', 'h', { observedAt: '2031-04-15T08:00:00Z' }),
];
const UNTIMED_NODES = [...TIMED_NODES, 's5'];
const UNTIMED_EDGES = [...TIMED_EDGES, edgeOf('w5', 's5', 'h')];

function summary(result: Outcome['result']) {
  return result.findings.map((finding) => ({
    node: stableIdOf(finding.payload['node']),
    direction: finding.payload['direction'],
    status: finding.payload['status'],
    links: finding.counts.find((entry) => entry.name === 'links')?.count,
    evidence: sorted(stableIds(finding.evidence)),
  }));
}
const exactMembers = (value: number) => ({ quality: 'exact', value, scope: 'members' });
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

const hFinding = (links: number, evidence: string[]) => [{ node: 'h', direction: 'in', status: 'fan', links: exactMembers(links), evidence }];
const FAN_IN = { algorithm: 'fan_in_out', version: '1.1.0', settings: { minLinks: 4, direction: 'in' } };
const WINDOWED = { algorithm: 'fan_in_out_windowed', version: '1.1.0', settings: { minLinks: 3, direction: 'in', ...WINDOW } };

async function fourLinks(runner: AnalysisRunner): Promise<Outcome> {
  const request: AnalysisRequest = { ...FAN_IN, projection: projectionOf(FAN_NODES, FAN_EDGES) };
  const result = await runner.run(request);
  return {
    title: 'Fan-in: four links into one node',
    request,
    result,
    known: ['one finding: node h, direction in, status fan, links exact 4 (members), evidence f1, f2, f3, f4', 'the edge out of h and the edge between x and y are not links into any fan'],
    checks: [{ label: 'the one finding is h with four links', ok: same(summary(result), hFinding(4, ['f1', 'f2', 'f3', 'f4'])) }],
  };
}

async function fiveAskedFourPresent(runner: AnalysisRunner): Promise<Outcome> {
  const request: AnalysisRequest = { ...FAN_IN, settings: { minLinks: 5, direction: 'in' }, projection: projectionOf(FAN_NODES, FAN_EDGES) };
  const result = await runner.run(request);
  return {
    title: 'Fan-in: five links asked for, four present',
    request,
    result,
    known: ['no finding: the count of links into h is exact 4, below 5'],
    checks: [{ label: 'there is no finding', ok: result.findings.length === 0 }, { label: 'the run is complete', ok: result.completion.status === 'complete' }],
  };
}

async function insideWindow(runner: AnalysisRunner): Promise<Outcome> {
  const request: AnalysisRequest = { ...WINDOWED, projection: projectionOf(TIMED_NODES, TIMED_EDGES) };
  const result = await runner.run(request);
  return {
    title: 'Fan-in inside a time window',
    request,
    result,
    known: ['one finding: node h is a fan with links exact 3 (members), evidence w1, w2, w3', 'w4 was seen in April, outside the window, so it is not counted or cited'],
    checks: [
      { label: 'the one finding is h with three links', ok: same(summary(result), hFinding(3, ['w1', 'w2', 'w3'])) },
      { label: 'the edge outside the window is not cited', ok: result.findings.every((finding) => !stableIds(finding.evidence).includes('w4')) },
    ],
  };
}

async function untimedEdge(runner: AnalysisRunner): Promise<Outcome> {
  const request: AnalysisRequest = { ...WINDOWED, projection: projectionOf(UNTIMED_NODES, UNTIMED_EDGES) };
  const result = await runner.run(request);
  return {
    title: 'Fan-in inside a time window, with one edge that has no time',
    request,
    result,
    known: ['the same finding as before: h with links exact 3', 'skipped: missing-time exact 1 (the edge w5 has no time and is not counted)'],
    checks: [
      { label: 'the finding is unchanged', ok: same(summary(result), hFinding(3, ['w1', 'w2', 'w3'])) },
      { label: 'the edge without a time is skipped once', ok: same(result.skipped, [{ code: 'missing-time', count: { quality: 'exact', value: 1, scope: 'input' } }]) },
    ],
  };
}

export const fanDemo: Demo = {
  name: 'fan-in-out',
  run: async (runner) => ({ outcomes: [await fourLinks(runner), await fiveAskedFourPresent(runner), await insideWindow(runner), await untimedEdge(runner)], notes: [] }),
};
