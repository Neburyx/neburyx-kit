import type { ProjectionEdge } from '@neburyx-kit/contracts';
import { actorNode, coverageOf, exactCount, nothingBeyond, party, storedEdge } from '../build.ts';
import type { CaseBuilder } from '../types.ts';

const pad = (value: number): string => String(value).padStart(3, '0');
const ids = (from: number, count: number): string[] => Array.from({ length: count }, (_, index) => `p-${pad(from + index)}`);

/** The modularity of a partition, from the edge count of the whole graph and, for each group, its internal edges and the sum of its members' degrees. */
const modularity = (edges: number, groups: readonly { readonly internal: number; readonly degrees: number }[]): number =>
  groups.reduce((total, group) => total + group.internal / edges - (group.degrees / (2 * edges)) ** 2, 0);

/** Two cliques of five joined by one bridge: the partition into the two cliques is the one of highest modularity, 2 × (e / m − 1/4) for e edges in a clique and m edges in all. */
const communityCliques: CaseBuilder = {
  name: 'community-cliques',
  build() {
    const size = 5;
    const clique = (from: number): ProjectionEdge[] =>
      ids(from, size).flatMap((first, index) => ids(from, size).slice(index + 1).map((second) => storedEdge('LINKED', party(first), party(second), `e-${first}-${second}`)));
    const edges = [...clique(0), ...clique(size), storedEdge('LINKED', party(`p-${pad(size - 1)}`), party(`p-${pad(size)}`), 'e-bridge')];
    const nodes = ids(0, 2 * size).map((id) => actorNode(id));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edges.length, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const internal = (size * (size - 1)) / 2;
    return {
      summary: 'Two cliques of five joined by one bridge edge, for the community measure.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: { coverage, communities: { groups: [ids(0, size), ids(size, size)], singletons: 0, modularity: modularity(edges.length, [{ internal, degrees: 2 * internal + 1 }, { internal, degrees: 2 * internal + 1 }]) } },
    };
  },
};

const undirected = (edge: ProjectionEdge): ProjectionEdge => ({ ...edge, direction: 'undirected' });

/**
 * Edges of mixed kinds, where the count of edges between two nodes decides the partition: a triangle with each pair joined twice (a reciprocal pair, two parallel edges, a
 * directed and an undirected edge), a second triangle joined once, a node tied to the first triangle by a reciprocal pair and to the second by one undirected edge, a self-loop and a node with no edge.
 */
const communityMixed: CaseBuilder = {
  name: 'community-mixed',
  build() {
    const [a, b, c, g, d, e, f, h] = ids(0, 8);
    const edge = (id: string, from: string | undefined, to: string | undefined): ProjectionEdge => storedEdge('LINKED', party(from ?? ''), party(to ?? ''), id);
    const edges: ProjectionEdge[] = [
      edge('e-ab-1', a, b),
      edge('e-ab-2', b, a),
      edge('e-bc-1', b, c),
      edge('e-bc-2', b, c),
      edge('e-ac-1', a, c),
      undirected(edge('e-ac-2', a, c)),
      edge('e-de', d, e),
      edge('e-ef', e, f),
      edge('e-df', d, f),
      edge('e-ga-1', a, g),
      edge('e-ga-2', g, a),
      undirected(edge('e-gd', g, d)),
      edge('e-loop', b, b),
    ];
    const nodes = ids(0, 8).map((id) => actorNode(id));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edges.length, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    return {
      summary: 'Parallel, reciprocal and mixed-direction edges, a self-loop and a node with no edge, for the community measure.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: {
        coverage,
        communities: {
          groups: [[a, b, c, g], [d, e, f]].map((group) => group.map((id) => id ?? '')),
          singletons: h === undefined ? 0 : 1,
          modularity: modularity(12, [{ internal: 8, degrees: 17 }, { internal: 3, degrees: 7 }]),
        },
      },
    };
  },
};

/** Three cliques of different sizes in a chain, one bridge between neighbours, for the order of communities and for `top`. */
const communitySizes: CaseBuilder = {
  name: 'community-sizes',
  build(rng) {
    const largest = rng.between(6, 8);
    const sizes = [largest, largest - 1, largest - 2];
    const starts = [0, sizes[0] ?? 0, (sizes[0] ?? 0) + (sizes[1] ?? 0)];
    const clique = (from: number, count: number): ProjectionEdge[] =>
      ids(from, count).flatMap((first, index) => ids(from, count).slice(index + 1).map((second) => storedEdge('LINKED', party(first), party(second), `e-${first}-${second}`)));
    const edges = [
      ...sizes.flatMap((count, index) => clique(starts[index] ?? 0, count)),
      storedEdge('LINKED', party(`p-${pad((starts[1] ?? 0) - 1)}`), party(`p-${pad(starts[1] ?? 0)}`), 'e-bridge-1'),
      storedEdge('LINKED', party(`p-${pad((starts[2] ?? 0) - 1)}`), party(`p-${pad(starts[2] ?? 0)}`), 'e-bridge-2'),
    ];
    const total = sizes.reduce((sum, count) => sum + count, 0);
    const nodes = ids(0, total).map((id) => actorNode(id));
    const coverage = coverageOf({ scope: 'input', terms: [exactCount(edges.length, 'input')], notRetrieved: nothingBeyond, uncounted: 0 });
    const parts = sizes.map((count, index) => ({ internal: (count * (count - 1)) / 2, degrees: count * (count - 1) + (index === 1 ? 2 : 1) }));
    return {
      summary: 'Three cliques of different sizes in a chain, joined by single bridge edges, for the order of communities.',
      projection: { coverage, nodes, edges, incompleteLinks: [] },
      expected: { coverage, communities: { groups: sizes.map((count, index) => ids(starts[index] ?? 0, count)), singletons: 0, modularity: modularity(edges.length, parts) } },
    };
  },
};

export const communityCases: readonly CaseBuilder[] = [communityCliques, communityMixed, communitySizes];
