import type { AnalysisResult } from '@neburyx-kit/contracts';
import type { AnalysisRequest, AnalysisRunner } from '@neburyx-kit/graph-analysis';
import { describe, expect, it, vi } from 'vitest';
import type { Demo } from '../outcome.ts';
import { createDemoRunner } from '../runner.ts';
import { centralityDemo } from './centrality.ts';
import { communitiesDemo } from './communities.ts';
import { cyclesDemo } from './cycles.ts';
import { fanDemo } from './fan.ts';
import { limitsDemo } from './limits.ts';
import { sharedIdentifiersDemo } from './shared-identifiers.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const real = createDemoRunner();

/** A runner that gives the real result with one change made to it, for the algorithm named. */
function tampering(algorithm: string, edit: (result: AnalysisResult) => AnalysisResult): AnalysisRunner {
  return { ...real, run: async (request: AnalysisRequest) => (request.algorithm === algorithm ? edit(await real.run(request)) : real.run(request)) };
}

const copy = (result: AnalysisResult): AnalysisResult => structuredClone(result);

async function failing(demo: Demo, runner: AnalysisRunner): Promise<string[]> {
  const { outcomes } = await demo.run(runner, 42);
  return outcomes.flatMap((outcome) => outcome.checks.filter((check) => !check.ok).map((check) => check.label));
}

describe('a demo\'s own checks catch a wrong result', () => {
  it('has no failing check when the result is as the library gave it', async () => {
    for (const demo of [sharedIdentifiersDemo, centralityDemo, fanDemo, cyclesDemo, communitiesDemo, limitsDemo]) expect(await failing(demo, real), demo.name).toEqual([]);
  });

  it('fails the evidence check when a finding drops one evidence reference', async () => {
    const dropped = tampering('shared_identifiers', (result) => {
      const edited = copy(result);
      const first = edited.findings[0];
      return { ...edited, findings: edited.findings.map((finding) => (finding === first && first !== undefined ? { ...finding, evidence: finding.evidence.slice(1) } : finding)) };
    });
    expect(await failing(sharedIdentifiersDemo, dropped)).toContain('each group cites the edges between its actors and its identifier nodes');
  });

  it('fails the order check when two ranking rows swap, and the score check when a PageRank score moves by 2e-12', async () => {
    const edit = (change: (ranking: unknown[]) => void) => (result: AnalysisResult): AnalysisResult => {
      const edited = copy(result);
      const ranking = edited.findings[0]?.payload['ranking'];
      if (Array.isArray(ranking)) change(ranking);
      return edited;
    };
    const swapped = tampering('betweenness_centrality', edit((ranking) => ranking.reverse()));
    expect(await failing(centralityDemo, swapped)).toContain('the node order is the stated order');
    const moved = tampering('pagerank', edit((ranking) => {
      const row: unknown = ranking[0];
      if (typeof row === 'object' && row !== null && 'score' in row && typeof row.score === 'number') row.score += 2e-12;
    }));
    const labels = await failing(centralityDemo, moved);
    expect(labels.some((label) => label.startsWith('scores are within'))).toBe(true);
  });

  it('fails the finding check when the fan count is exact 3 instead of 4', async () => {
    const wrong = tampering('fan_in_out', (result) => {
      const edited = copy(result);
      for (const finding of edited.findings) for (const entry of finding.counts) if (entry.name === 'links') entry.count = { quality: 'exact', value: 3, scope: 'members' };
      return edited;
    });
    expect(await failing(fanDemo, wrong)).toContain('the one finding is h with four links');
  });

  it('fails the cycle check when two cycles change places', async () => {
    const reordered = tampering('find_cycles', (result) => ({ ...copy(result), findings: [...result.findings].reverse() }));
    expect(await failing(cyclesDemo, reordered)).toContain('the cycles are the three stated, in the stated order');
  });

  it('fails the community check when two communities change places', async () => {
    const reordered = tampering('louvain_communities', (result) => {
      const [summary, ...communities] = copy(result).findings;
      return { ...copy(result), findings: summary === undefined ? [] : [summary, ...communities.reverse()] };
    });
    expect(await failing(communitiesDemo, reordered)).toContain('the communities are the stated groups, largest first');
  });

  it('fails the limits checks when the count of cycles left is exact', async () => {
    const exact = tampering('find_cycles', (result) => {
      const edited = copy(result);
      if (edited.completion.status === 'partial') for (const entry of edited.completion.notDone) entry.count = { quality: 'exact', value: 1, scope: 'input' };
      return edited;
    });
    const labels = await failing(limitsDemo, exact);
    expect(labels).toContain('no count of the work left is exact');
    expect(labels).toContain('the count of what was not done is a lowerBound of 1');
  });
});
