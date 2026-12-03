import type { Projection, ProjectionEdge } from '@neburyx-kit/contracts';
import { buildProjection, exactCoverage, node, storedEdge } from './projections.ts';

/** One cycle the scenario planted, written from its parameters: the stable IDs of its nodes and edges in walk order from its smallest node. */
export interface PlantedCycle {
  readonly length: number;
  readonly nodes: readonly string[];
  readonly edges: readonly string[];
  readonly increasing: boolean;
}

export interface CycleScenario {
  readonly projection: Projection;
  readonly cycles: readonly PlantedCycle[];
}

interface Draw {
  between(min: number, max: number): number;
}

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');
const instant = (offset: number): string => new Date(Date.UTC(2026, 1, 1, 0, offset)).toISOString().replace('.000Z', 'Z');

/**
 * Directed cycles of lengths 1 to 4 (one or two of each, drawn from the case's own sequence) among edges that close no cycle: a chain of fresh nodes,
 * and one-way links between the planted cycles. When `timed`, each cycle's times increase around it from its first edge, or (for a cycle of two or more edges) are all
 * the same instant, by a draw.
 */
export function plantCycles(rng: Draw, timed: boolean): CycleScenario {
  const nodes = [];
  const edges: ProjectionEdge[] = [];
  const cycles: PlantedCycle[] = [];
  let clock = 0;
  let index = 0;
  for (const length of [1, 2, 3, 4]) {
    for (let copy = rng.between(1, 2); copy > 0; copy -= 1) {
      const names = Array.from({ length }, (_, position) => `k${pad(index)}-${position}`);
      const increasing = length === 1 || rng.between(0, 1) === 0;
      names.forEach((name) => nodes.push(node(name)));
      const ids = names.map((_, position) => `ek${pad(index)}-${position}`);
      names.forEach((name, position) => {
        const time = increasing ? clock + position : clock;
        edges.push(storedEdge(ids[position] ?? '', name, names[(position + 1) % length] ?? name, timed ? { observedAt: instant(time) } : {}));
      });
      clock += length + 1;
      cycles.push({ length, nodes: names, edges: ids, increasing });
      index += 1;
    }
  }
  const planted = index;
  for (let from = 0; from + 1 < planted; from += 1) {
    const to = rng.between(from + 1, planted - 1);
    edges.push(storedEdge(`xl${pad(from)}`, `k${pad(from)}-0`, `k${pad(to)}-0`, timed ? { observedAt: instant(clock + from) } : {}));
  }
  const chain = rng.between(3, 6);
  for (let step = 0; step < chain; step += 1) {
    nodes.push(node(`z${pad(step)}`));
    edges.push(storedEdge(`ez${pad(step)}`, step === 0 ? 'k00-0' : `z${pad(step - 1)}`, `z${pad(step)}`, timed ? { observedAt: instant(clock + step) } : {}));
  }
  return { projection: buildProjection({ nodes, edges, coverage: exactCoverage(edges.length) }), cycles };
}
