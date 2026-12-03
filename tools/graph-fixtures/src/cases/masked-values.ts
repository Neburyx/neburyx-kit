import type { ProjectionEdge, ProjectionNode, PropertyValue } from '@neburyx-kit/contracts';
import { actorNode, coverageOf, exactCount, identifierNode, instantFrom, marker, nothingBeyond, party, presentText, storedEdge } from '../build.ts';
import { ROLES, type CaseBuilder } from '../types.ts';

const pad = (value: number): string => String(value).padStart(3, '0');
const masked = (key: string): PropertyValue => ({ key, state: 'masked' });
const unavailable = (key: string): PropertyValue => ({ key, state: 'unavailable' });

/**
 * Identifier values in every state: two masked, two unavailable, a masked one beside a present one, and a present value that two identifiers share.
 * A masked or unavailable value is never equal to another, so only the last pair groups its actors.
 */
export const maskedValues: CaseBuilder = {
  name: 'masked-values',
  build(rng) {
    const shared = `shared-${rng.hex(8)}`;
    const identifierValues: PropertyValue[] = [masked('value'), masked('value'), unavailable('value'), unavailable('value'), masked('value'), presentText('value', `unique-${rng.hex(8)}`), presentText('value', shared), presentText('value', shared)];
    const nodes: ProjectionNode[] = [];
    const edges: ProjectionEdge[] = [];
    identifierValues.forEach((value, index) => {
      const n = index + 1;
      nodes.push(actorNode(`p-${pad(n)}`, n === 1 ? [masked('label')] : n === 3 ? [unavailable('label')] : n === 2 || n === 4 ? [presentText('label', 'plain')] : []));
      nodes.push(identifierNode(`m-${pad(n)}`, [value]));
      edges.push(storedEdge('HAS_MARKER', party(`p-${pad(n)}`), marker(`m-${pad(n)}`), `e-${pad(n)}`, ROLES.identifier));
    });
    edges.push({ ...storedEdge('LINKED', party('p-001'), party('p-002'), 'e-100'), observedAt: instantFrom(rng), values: [masked('note'), unavailable('flag')] });
    edges.push({ ...storedEdge('LINKED', party('p-003'), party('p-004'), 'e-101'), observedAt: instantFrom(rng), values: [presentText('note', 'plain'), presentText('flag', 'plain')] });

    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edges.length, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    return {
      summary: 'Identifier values that are masked, unavailable or present, on nodes and on one edge, with the actors a masked or unavailable value must never group.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: {
        coverage,
        sharedByValue: [{ identifier: ['m-007', 'm-008'], value: shared, actors: ['p-007', 'p-008'] }],
        skippedValues: { masked: 3, unavailable: 2 },
        valueCounts: { masked: 3 + 1 + 1, unavailable: 2 + 1 + 1 },
      },
    };
  },
};
