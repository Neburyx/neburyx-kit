import type { ProjectionEdge, ProjectionNode } from '@neburyx-kit/contracts';
import { actorNode, coverageOf, exactCount, identifierNode, marker, nothingBeyond, party, presentText, storedEdge } from '../build.ts';
import { ROLES, type CaseBuilder, type SharedGroup } from '../types.ts';

const pad = (value: number): string => String(value).padStart(3, '0');

/**
 * Actors that share an identifier. One group of actors links to one identifier node; another group links to different identifier nodes that hold
 * the same present value; one actor links to an identifier that nobody else shares.
 */
export const sharedIdentifiers: CaseBuilder = {
  name: 'shared-identifiers',
  build(rng) {
    const nodes: ProjectionNode[] = [];
    const edges: ProjectionEdge[] = [];
    let actorCount = 0;
    let markerCount = 0;
    let edgeCount = 0;
    const newActor = (): string => {
      actorCount += 1;
      nodes.push(actorNode(`p-${pad(actorCount)}`));
      return `p-${pad(actorCount)}`;
    };
    const newMarker = (text: string): string => {
      markerCount += 1;
      const id = `m-${pad(markerCount)}`;
      nodes.push(identifierNode(id, [presentText('value', text)]));
      return id;
    };
    const link = (actor: string, markerId: string): void => {
      edgeCount += 1;
      edges.push(storedEdge('HAS_MARKER', party(actor), marker(markerId), `e-${pad(edgeCount)}`, ROLES.identifier));
    };

    const byNodeActors = Array.from({ length: rng.between(2, 4) }, newActor);
    const sharedNode = newMarker(`node-${rng.hex(8)}`);
    for (const actor of byNodeActors) link(actor, sharedNode);

    const valueText = `shared-${rng.hex(8)}`;
    const byValueMarkers = [newMarker(valueText), newMarker(valueText)];
    const byValueActors = [newActor(), newActor()];
    byValueActors.forEach((actor, index) => link(actor, byValueMarkers[index] ?? sharedNode));

    const lone = newActor();
    link(lone, newMarker(`lone-${rng.hex(8)}`));

    const sharedByNode: SharedGroup[] = [{ identifier: [sharedNode], actors: byNodeActors }];
    const sharedByValue: SharedGroup[] = [{ identifier: byValueMarkers, value: valueText, actors: byValueActors }];
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edgeCount, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    return {
      summary: 'Actors that share one identifier node, actors that share one present value across different identifier nodes, and one actor that shares nothing.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: { coverage, sharedByNode, sharedByValue },
    };
  },
};
