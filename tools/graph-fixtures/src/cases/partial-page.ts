import { COUNT_SCOPES, type ProjectionEdge } from '@neburyx-kit/contracts';
import { actorNode, coverageOf, exactCount, lowerBoundCount, party, storedEdge } from '../build.ts';
import type { CaseBuilder } from '../types.ts';

const pad = (value: number): string => String(value).padStart(3, '0');

/**
 * One page of a larger read. The scenario: the page holds the actors and the relationships among them; at least five more relationships lie beyond it
 * for the actors whose remainder could be counted, and two actors' remainders could not be counted at all.
 */
export const partialPage: CaseBuilder = {
  name: 'partial-page',
  build(rng) {
    const actors = rng.between(6, 9);
    const edges: ProjectionEdge[] = Array.from({ length: actors - 1 }, (_, index) => storedEdge('LINKED', party(`p-${pad(index + 1)}`), party(`p-${pad(index + 2)}`), `e-${pad(index + 1)}`));
    const coverage = coverageOf({ scope: 'page', terms: [exactCount(edges.length, 'page')], notRetrieved: lowerBoundCount(5, COUNT_SCOPES.notRetrieved), uncounted: 2 });
    return {
      summary: 'A page of a larger read: the relationships on the page are counted exactly within the page, what lies beyond is only a lower bound, and some remainders are uncounted.',
      projection: { coverage, nodes: Array.from({ length: actors }, (_, index) => actorNode(`p-${pad(index + 1)}`)), edges, incompleteLinks: [] },
      expected: { coverage },
    };
  },
};
