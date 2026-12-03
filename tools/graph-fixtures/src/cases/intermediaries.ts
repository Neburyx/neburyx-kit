import { COUNT_SCOPES, type CountLabel, type IncompleteLink, type ProjectionEdge, type ProjectionNode } from '@neburyx-kit/contracts';
import { actorNode, amountFrom, coverageOf, exactCount, instantFrom, lowerBoundCount, nothingBeyond, party, relay, storedRef, type CoverageScenario } from '../build.ts';
import type { Rng } from '../rng.ts';
import { ROLES, SKIP_REASONS, SOURCE_ID, type CaseBuilder, type Expected, type SkipReason } from '../types.ts';

type Pieces = { nodes: ProjectionNode[]; edges: ProjectionEdge[]; incompleteLinks: IncompleteLink[] };

const pad = (value: number): string => String(value).padStart(3, '0');

function completeLink(pieces: Pieces, rng: Rng, n: number): void {
  const from = party(`p-${pad(n * 2 - 1)}`);
  const to = party(`p-${pad(n * 2)}`);
  const middle = relay(`r-${pad(n)}`);
  pieces.nodes.push(actorNode(from.stableId), actorNode(to.stableId));
  pieces.edges.push({
    ref: { form: 'via', sourceId: SOURCE_ID, intermediary: middle, firstLeg: storedRef('FEEDS', 'Party', 'Relay', `l-${pad(n * 2 - 1)}`), secondLeg: storedRef('DRAINS', 'Relay', 'Party', `l-${pad(n * 2)}`) },
    from,
    to,
    direction: 'directed',
    role: ROLES.valueLink,
    observedAt: instantFrom(rng),
    amount: amountFrom(rng),
  });
}

function skippedRelay(pieces: Pieces, n: number, reason: SkipReason): void {
  const held = party(`p-${pad(n * 2 - 1)}`);
  pieces.nodes.push(actorNode(held.stableId));
  pieces.incompleteLinks.push({ intermediary: relay(`r-${pad(n)}`), reasons: [reason] });
}

const byReason = (...reasons: SkipReason[]): Record<SkipReason, number> => Object.fromEntries(SKIP_REASONS.map((reason) => [reason, reasons.filter((r) => r === reason).length])) as Record<SkipReason, number>;

function scenario(scope: 'input' | 'page', retrieved: readonly CountLabel[], beyond: CountLabel): CoverageScenario {
  return { scope, terms: retrieved, notRetrieved: beyond, uncounted: 0 };
}

function intermediaryCase(name: string, summary: string, build: (pieces: Pieces, rng: Rng) => void, links: number, skipped: readonly SkipReason[], scope: 'input' | 'page'): CaseBuilder {
  return {
    name,
    build(rng) {
      const pieces: Pieces = { nodes: [], edges: [], incompleteLinks: [] };
      build(pieces, rng);
      const beyond = skipped.length === 0 ? nothingBeyond : lowerBoundCount(skipped.length, COUNT_SCOPES.notRetrieved);
      const coverage = coverageOf(scenario(scope, [exactCount(links * 2, scope)], beyond));
      const expectedCoverage = coverageOf(scenario(scope, [exactCount(links * 2, scope)], beyond));
      const expected: Expected = { coverage: expectedCoverage, completeLinks: links, referencesPerLink: 3, skipped: { total: skipped.length, byReason: byReason(...skipped) } };
      return { summary, projection: { coverage, ...pieces }, expected };
    },
  };
}

export const intermediaryCases: readonly CaseBuilder[] = [
  intermediaryCase('intermediary-complete', 'An intermediary read with both authorized legs: one link that holds the intermediary and the two legs.', (p, rng) => completeLink(p, rng, 1), 1, [], 'input'),
  intermediaryCase('intermediary-leg-missing', 'An intermediary whose first leg is read but not projected, its second leg missing: no link, one incomplete link.', (p) => skippedRelay(p, 1, 'leg-missing'), 0, ['leg-missing'], 'input'),
  intermediaryCase('intermediary-leg-masked', 'An intermediary whose second leg is masked: no link, one incomplete link.', (p) => skippedRelay(p, 1, 'leg-masked'), 0, ['leg-masked'], 'input'),
  intermediaryCase('intermediary-leg-unauthorized', 'An intermediary whose second leg is not authorized: no link, one incomplete link.', (p) => skippedRelay(p, 1, 'leg-unauthorized'), 0, ['leg-unauthorized'], 'input'),
  intermediaryCase('intermediary-page-partial', 'An intermediary cut off by the end of a page: no link, one incomplete link, and a page that says more may follow.', (p) => skippedRelay(p, 1, 'page-partial'), 0, ['page-partial'], 'page'),
  intermediaryCase(
    'intermediary-combined',
    'One page holding one complete link and one intermediary for each reason it can be skipped.',
    (p, rng) => {
      completeLink(p, rng, 1);
      skippedRelay(p, 2, 'leg-missing');
      skippedRelay(p, 3, 'leg-masked');
      skippedRelay(p, 4, 'leg-unauthorized');
      skippedRelay(p, 5, 'page-partial');
    },
    1,
    ['leg-missing', 'leg-masked', 'leg-unauthorized', 'page-partial'],
    'page',
  ),
];

