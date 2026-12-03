import type { Finding } from '@neburyx-kit/contracts';
import { isMainThread, threadId } from 'node:worker_threads';
import { defineSynchronous } from '../synchronous.ts';

/** The same finding as the cooperative degree sample, computed in a worker. */
export const degreeInWorker = defineSynchronous(({ nodes, edges }, settings, context) => {
  const minimum = typeof settings['minDegree'] === 'number' ? settings['minDegree'] : 1;
  const findings: Finding[] = [];
  for (const [index, node] of nodes.entries()) {
    if (!context.step()) return { findings, notDone: [{ code: 'limit-steps' as const, count: { quality: 'lowerBound' as const, value: nodes.length - index, scope: 'input' } }] };
    const own = edges.filter((edge) => [edge.from, edge.to].some((end) => end.stableId === node.ref.stableId));
    if (own.length >= minimum) findings.push({ payload: { node: node.ref.stableId, degree: own.length }, evidence: own.map((edge) => edge.ref), counts: [{ name: 'degree', count: { quality: 'exact', value: own.length, scope: 'input' } }] });
  }
  return { findings };
});

/** Says which thread it ran on. */
export const whereAmI = defineSynchronous(({ edges }) => ({ findings: edges.slice(0, 1).map((edge) => ({ payload: { inWorker: !isMainThread, threadId }, evidence: [edge.ref], counts: [] })) }));

/** Holds the thread for `ms` milliseconds, then answers. */
export const spinFor = defineSynchronous(({ edges }, settings) => {
  const end = performance.now() + (typeof settings['ms'] === 'number' ? settings['ms'] : 0);
  while (performance.now() < end) continue;
  return { findings: edges.slice(0, 1).map((edge) => ({ payload: { spun: true }, evidence: [edge.ref], counts: [] })) };
});

/** Never answers. */
export const spinForever = defineSynchronous(() => {
  for (;;) continue;
});

/** Counts `batches` steps and stops, with the work not done as a lower bound, when `maxSteps` is passed. */
export const countSteps = defineSynchronous(({ edges }, settings, context) => {
  const batches = typeof settings['batches'] === 'number' ? settings['batches'] : 1;
  const first = edges[0];
  for (let index = 0; index < batches; index += 1) {
    if (!context.step()) {
      const usable = settings['usable'] !== false;
      return { findings: first === undefined || !usable ? [] : [{ payload: { done: index }, evidence: [first.ref], counts: [] }], notDone: [{ code: 'limit-steps' as const, count: { quality: 'lowerBound' as const, value: batches - index, scope: 'input' } }], usable };
    }
  }
  return { findings: first === undefined ? [] : [{ payload: { done: batches }, evidence: [first.ref], counts: [] }] };
});

/** Reads a masked key and counts the skip inside the worker. */
export const readsValues = defineSynchronous(({ nodes }, _settings, context) => {
  for (const node of nodes) context.read.value(node, 'k');
  return { findings: [] };
});

export const throwsInside = (): never => {
  throw new Error('the algorithm failed');
};

export const exitsEarly = (): never => process.exit(0);

export const answersWithJunk = (): unknown => ({ nothing: 'useful' });
