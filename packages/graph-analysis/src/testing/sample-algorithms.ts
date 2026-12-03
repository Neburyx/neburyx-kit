import type { Finding } from '@neburyx-kit/contracts';
import type { CooperativeAlgorithm, SynchronousAlgorithm } from '../algorithm.ts';

/** A sample cooperative algorithm: the nodes with at least `minDegree` edges, each citing its edges. It counts a step and yields at each node. */
export const degreeSample: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'sample_degree',
  version: '1.0.0',
  settingsSchema: { type: 'object', properties: { minDegree: { type: 'integer', minimum: 1 } }, additionalProperties: false },
  run: async ({ nodes, edges }, settings, context) => {
    const minimum = typeof settings['minDegree'] === 'number' ? settings['minDegree'] : 1;
    const findings: Finding[] = [];
    for (const [index, node] of nodes.entries()) {
      await context.checkpoint();
      if (!context.step()) return { findings, notDone: [{ code: 'limit-steps', count: { quality: 'lowerBound', value: nodes.length - index, scope: 'input' } }] };
      const own = edges.filter((edge) => [edge.from, edge.to].some((end) => end.stableId === node.ref.stableId));
      if (own.length >= minimum) findings.push({ payload: { node: node.ref.stableId, degree: own.length }, evidence: own.map((edge) => edge.ref), counts: [{ name: 'degree', count: { quality: 'exact', value: own.length, scope: 'input' } }] });
    }
    return { findings };
  },
};

/** A sample that reads the text `key` of each node and the time of each edge: nodes sharing a present value are one finding, citing their edges. */
export const sharedValueSample: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'sample_shared_value',
  version: '1.0.0',
  settingsSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false },
  run: async ({ nodes, edges }, settings, context) => {
    const key = typeof settings['key'] === 'string' ? settings['key'] : '';
    const groups = new Map<string, string[]>();
    for (const node of nodes) {
      await context.checkpoint();
      if (!context.step()) return { findings: [], notDone: [{ code: 'limit-steps', count: { quality: 'unknown', scope: 'input' } }], usable: false };
      const value = context.read.value(node, key);
      if (value !== undefined) groups.set(value.text, [...(groups.get(value.text) ?? []), node.ref.stableId]);
    }
    for (const edge of edges) context.read.time(edge);
    const findings: Finding[] = [];
    for (const [text, members] of [...groups.entries()].sort(([left], [right]) => (left < right ? -1 : 1))) {
      const cited = edges.filter((edge) => members.includes(edge.from.stableId) || members.includes(edge.to.stableId)).map((edge) => edge.ref);
      if (members.length > 1 && cited.length > 0) findings.push({ payload: { members, value: text }, evidence: cited, counts: [{ name: 'members', count: { quality: 'exact', value: members.length, scope: 'input' } }] });
    }
    return { findings };
  },
};

/** The same sample, declaring that it needs the physical members of every folded edge. */
export const memberDegreeSample: CooperativeAlgorithm = { ...degreeSample, name: 'sample_member_degree', needsMemberData: true };

export interface LoopHooks {
  /** Called after each unit of work with its index. */
  readonly onBatch?: (index: number) => void;
}

/**
 * A sample cooperative algorithm that does `batches` units of work, each costing `workMs` of processor time, and cites the first edge. `unit` says which
 * meter it counts against: `steps`, `cycles`, or `path` (a search that must stop at `maxPathLength`). It reports the limit it reached with the work not done.
 */
export function createLoopSample(hooks: LoopHooks = {}): CooperativeAlgorithm {
  return {
    kind: 'cooperative',
    name: 'sample_loop',
    version: '1.0.0',
    settingsSchema: {
      type: 'object',
      properties: { batches: { type: 'integer', minimum: 0 }, workMs: { type: 'number', minimum: 0 }, unit: { type: 'string', enum: ['steps', 'cycles', 'path'] }, usable: { type: 'boolean' } },
      additionalProperties: false,
    },
    run: async ({ edges }, settings, context) => {
      const batches = typeof settings['batches'] === 'number' ? settings['batches'] : 1;
      const workMs = typeof settings['workMs'] === 'number' ? settings['workMs'] : 0;
      const unit = settings['unit'] ?? 'steps';
      const usable = settings['usable'] !== false;
      const first = edges[0];
      const answer = (done: number, code?: 'limit-steps' | 'limit-cycles' | 'limit-path-length') => {
        const findings = first === undefined || (code !== undefined && !usable) ? [] : [{ payload: { done }, evidence: [first.ref], counts: [] }];
        if (code === undefined) return { findings };
        return { findings, notDone: [{ code, count: { quality: 'lowerBound' as const, value: batches - done, scope: 'input' } }], usable };
      };
      for (let index = 0; index < batches; index += 1) {
        await context.checkpoint();
        if (!context.step()) return answer(index, 'limit-steps');
        if (unit === 'cycles' && !context.cycle()) return answer(index, 'limit-cycles');
        if (unit === 'path' && index >= context.limits.maxPathLength) return answer(index, 'limit-path-length');
        const end = performance.now() + workMs;
        while (performance.now() < end) continue;
        hooks.onBatch?.(index);
      }
      return answer(batches);
    },
  };
}

const SAMPLE_MODULE = new URL('./sample-sync-module.ts', import.meta.url).href;

/** A sample synchronous algorithm: the function `exportName` of the sample module, run in a worker thread. */
export function createSyncSample(exportName: string, name = 'sample_sync'): SynchronousAlgorithm {
  return {
    kind: 'synchronous',
    name,
    version: '1.0.0',
    settingsSchema: { type: 'object', properties: { minDegree: { type: 'integer', minimum: 1 }, ms: { type: 'number', minimum: 0 }, batches: { type: 'integer', minimum: 0 }, usable: { type: 'boolean' } }, additionalProperties: false },
    module: { url: SAMPLE_MODULE, exportName },
  };
}
