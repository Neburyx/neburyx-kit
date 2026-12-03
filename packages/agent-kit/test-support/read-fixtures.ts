import type { CountLabel, Coverage, OperationDescriptor, ProjectionNode, ReadRequest, ReadResult, Reader } from '@neburyx-kit/contracts';

export const OPERATION: OperationDescriptor = {
  name: 'list_items',
  version: '1.0.0',
  parameters: {
    type: 'object',
    properties: { limit: { type: 'integer', minimum: 1, maximum: 100 }, filter: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false } },
    required: ['limit'],
    additionalProperties: false,
  },
};
export const OTHER_OPERATION: OperationDescriptor = { name: 'other_items', version: '1.0.0', parameters: { type: 'object', properties: {}, additionalProperties: false } };

export const exact = (value: number, scope = 'page'): CountLabel => ({ quality: 'exact', value, scope });
export const lowerBound = (value: number, scope = 'page'): CountLabel => ({ quality: 'lowerBound', value, scope });
export const estimated = (value: number, scope = 'page'): CountLabel => ({ quality: 'estimated', value, scope });
export const unknown = (scope = 'page'): CountLabel => ({ quality: 'unknown', scope });

export function coverageOf(parts: Partial<Coverage> = {}): Coverage {
  return { scope: 'page', retrieved: exact(1), notRetrieved: exact(0, 'not-retrieved'), uncounted: 0, ...parts };
}

export const nodeOf = (id: string): ProjectionNode => ({ ref: { sourceId: 'fixture', entityType: 'thing', stableId: id }, values: [] });
export const pageOf = (ids: readonly string[], coverage: Coverage = coverageOf()) => ({ elements: ids.map(nodeOf), coverage });

export interface ScriptedReader extends Reader {
  readonly requests: ReadRequest[];
  readonly signals: AbortSignal[];
}

/** A reader that returns the given results in order and notes each request; a result may be deliberately malformed, so it is typed loosely. */
export function scriptedReader(results: readonly unknown[]): ScriptedReader {
  const requests: ReadRequest[] = [];
  const signals: AbortSignal[] = [];
  let index = 0;
  return {
    requests,
    signals,
    read(request, signal) {
      requests.push(request);
      signals.push(signal);
      const next = results[index];
      index += 1;
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve(next as ReadResult);
    },
  };
}
