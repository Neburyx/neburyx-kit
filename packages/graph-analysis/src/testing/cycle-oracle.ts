import type { Projection, ProjectionEdge } from '@neburyx-kit/contracts';
import { buildProjection, node, storedEdge } from './projections.ts';

interface Source {
  upTo(max: number): number;
  between(min: number, max: number): number;
}

export interface Link {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly undirected: boolean;
  readonly time?: number | undefined;
}

/** A small random graph: directed, undirected, parallel and self edges between a few nodes. */
export function randomGraph(rng: Source): { nodes: string[]; links: Link[] } {
  const nodes = Array.from({ length: rng.between(3, 6) }, (_, at) => `n${at}`);
  const links = Array.from({ length: rng.between(4, 11) }, (_, at): Link => ({ id: `e${String(at).padStart(2, '0')}`, from: nodes[rng.upTo(nodes.length - 1)] ?? 'n0', to: nodes[rng.upTo(nodes.length - 1)] ?? 'n0', undirected: rng.upTo(2) === 0 }));
  return { nodes, links };
}

const minuteAt = (minutes: number): string => new Date(Date.UTC(2026, 1, 1, 0, minutes)).toISOString().replace('.000Z', 'Z');

/** The same kind of graph with times drawn from a few minutes (so ties happen) and some edges untimed, from a sequence of its own. */
export function randomTimedGraph(graphSource: Source, timeSource: Source): { nodes: string[]; links: Link[] } {
  const graph = randomGraph(graphSource);
  const rng = timeSource;
  return { nodes: graph.nodes, links: graph.links.map((link) => ({ ...link, time: rng.upTo(6) === 0 ? undefined : rng.upTo(4) })) };
}

export function projectionOf(graph: { nodes: string[]; links: Link[] }): Projection {
  const edges: ProjectionEdge[] = graph.links.map((link) =>
    storedEdge(link.id, link.from, link.to, { direction: link.undirected ? 'undirected' : 'directed', ...(link.time === undefined ? {} : { observedAt: minuteAt(link.time) }) }),
  );
  return buildProjection({ nodes: graph.nodes.map((id) => node(id)), edges });
}

const permutations = <Item>(items: readonly Item[]): Item[][] => (items.length <= 1 ? [[...items]] : items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest])));
const subsets = <Item>(items: readonly Item[], size: number): Item[][] => (size === 0 ? [[]] : items.flatMap((item, at) => subsets(items.slice(at + 1), size - 1).map((rest) => [item, ...rest])));

/** Whether some rotation of the times is strictly increasing; a missing time never qualifies. */
const someRotationIncreases = (times: readonly (number | undefined)[]): boolean =>
  times.every((time) => time !== undefined) && times.some((_, start) => times.every((_item, at) => at === 0 || (times[(start + at - 1) % times.length] ?? 0) < (times[(start + at) % times.length] ?? 0)));

/** Every cycle of the graph up to `bound` edges by trying every ordering of every set of nodes; a cycle is named by its sorted edge IDs. */
export function oracle(graph: { nodes: string[]; links: Link[] }, bound: number, increasing = false): Set<string> {
  return new Set(walks(graph, bound, increasing).map((walk) => walk.name));
}

interface Walk {
  readonly name: string;
  readonly start: string;
  readonly edges: readonly string[];
}

/**
 * The cycles with the walk the algorithm reports them in (from the smallest node; one whose edges are all undirected in the direction whose first edge is smaller
 * than its last), in the documented order: by that node, then by the edge IDs in walk order.
 */
export function orderedCycles(graph: { nodes: string[]; links: Link[] }, bound: number): string[] {
  return walks(graph, bound, false, true).sort((left, right) => (left.start === right.start ? compare(left.edges, right.edges) : left.start < right.start ? -1 : 1)).map((walk) => walk.name);
}

const compare = (left: readonly string[], right: readonly string[]): number => {
  for (let at = 0; at < Math.min(left.length, right.length); at += 1) if (left[at] !== right[at]) return (left[at] ?? '') < (right[at] ?? '') ? -1 : 1;
  return left.length - right.length;
};

function walks(graph: { nodes: string[]; links: Link[] }, bound: number, increasing: boolean, canonical = false): Walk[] {
  const found = new Map<string, Walk>();
  for (let size = 1; size <= Math.min(bound, graph.nodes.length); size += 1) {
    for (const subset of subsets(graph.nodes, size)) {
      for (const order of permutations(subset)) {
        const choices = order.map((from, at) => {
          const to = order[(at + 1) % size] ?? from;
          return graph.links.filter((link) => (link.from === from && link.to === to) || (link.undirected && link.from === to && link.to === from)).map((link) => link.id);
        });
        const walk = (at: number, chosen: string[]): void => {
          if (at === size) {
            const links = chosen.map((id) => graph.links.find((link) => link.id === id));
            const smallest = order.every((name) => name >= (order[0] ?? ''));
            const everyUndirected = links.every((link) => link?.undirected === true);
            const reported = !canonical || (smallest && (size === 1 || !everyUndirected || (chosen[0] ?? '') < (chosen[size - 1] ?? '')));
            if (reported && (!increasing || someRotationIncreases(links.map((link) => link?.time)))) {
              const name = [...chosen].sort().join('|');
              if (!found.has(name) || canonical) found.set(name, { name, start: order[0] ?? '', edges: [...chosen] });
            }
            return;
          }
          for (const id of choices[at] ?? []) if (!chosen.includes(id)) walk(at + 1, [...chosen, id]);
        };
        walk(0, []);
      }
    }
  }
  return [...found.values()];
}

