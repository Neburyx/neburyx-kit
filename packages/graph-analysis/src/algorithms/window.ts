import { isValidInstant, type JsonObject } from '@neburyx-kit/contracts';
import type { PreparedEdge } from '../algorithm.ts';
import { AnalysisRequestError } from '../errors.ts';

/** The window of the settings, each bound checked to name a day that exists. A bound the settings leave out is open. */
export function readWindow(settings: JsonObject): { start?: string; end?: string } {
  const window: { start?: string; end?: string } = {};
  for (const [key, field] of [['windowStart', 'start'], ['windowEnd', 'end']] as const) {
    const value = settings[key];
    if (typeof value !== 'string') continue;
    if (!isValidInstant(value)) throw new AnalysisRequestError('invalid-settings', `settings.${key}`);
    window[field] = value;
  }
  return window;
}

/** Of edges that share one canonical key, the last in the list: the top-level stored edge comes after the expanded member that has its key. */
export function lastOfEachKey(edges: readonly PreparedEdge[]): PreparedEdge[] {
  return edges.filter((edge, index) => edges[index + 1]?.id !== edge.id);
}
