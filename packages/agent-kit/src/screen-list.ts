import { COUNT_SCOPES, type CountLabel, type ToolResult } from '@neburyx-kit/contracts';
import { screen, type Matcher, type ScreeningList } from '@neburyx-kit/screening';
import { z } from 'zod';
import type { ToolImplementation } from './tool-set.ts';

export const SCREEN_LIST_NAME = 'screen_list';
export const NO_LIST_LOADED_CODE = 'no-list-loaded';
export const LIST_NOT_LOADED_CODE = 'list-not-loaded';
export const NOT_RETURNED_CODE = 'not-returned';
export const NOT_COMPARED_CODE = 'not-compared';

const text = (max: number): Record<string, unknown> => ({ type: 'string', minLength: 1, maxLength: max });
const countSchema = {
  type: 'object',
  properties: { quality: { enum: ['exact', 'lowerBound'] }, value: { type: 'integer', minimum: 0 }, scope: { type: 'string' } },
  required: ['quality', 'value', 'scope'],
  additionalProperties: false,
};

/** The descriptor of `screen_list`: kind `screening`, for server-side use. Its input is a closed object of typed fields. */
export const SCREEN_LIST_DESCRIPTOR = {
  name: SCREEN_LIST_NAME,
  version: '1.0.0',
  kind: 'screening',
  costClass: 'medium',
  inputSchema: {
    type: 'object',
    properties: {
      names: { type: 'array', maxItems: 10, items: text(256) },
      identifiers: { type: 'array', maxItems: 10, items: { type: 'object', properties: { kind: text(128), value: text(256) }, required: ['kind', 'value'], additionalProperties: false } },
      listIds: { type: 'array', maxItems: 20, items: text(128) },
      threshold: { type: 'number', minimum: 0, maximum: 1 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      matches: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            listId: { type: 'string' },
            version: { type: 'string' },
            provenance: { type: 'object', properties: { source: { type: 'string' }, publishedAt: { type: 'string' } }, required: ['source'], additionalProperties: false },
            entryId: { type: 'string' },
            term: { type: 'object', properties: { kind: { enum: ['name', 'identifier'] }, identifierKind: { type: 'string' }, value: { type: 'string' } }, required: ['kind', 'value'], additionalProperties: false },
            matchedValue: { type: 'string' },
            matcher: { type: 'object', properties: { id: { type: 'string' }, version: { type: 'string' } }, required: ['id', 'version'], additionalProperties: false },
            score: { type: 'number', minimum: 0, maximum: 1 },
            reasons: { type: 'array', minItems: 1, items: { type: 'object', properties: { code: { type: 'string' }, detail: { anyOf: [{ type: 'string' }, { type: 'number' }] } }, required: ['code'], additionalProperties: false } },
            explanation: { type: 'string' },
          },
          required: ['listId', 'version', 'provenance', 'entryId', 'term', 'matchedValue', 'matcher', 'score', 'reasons', 'explanation'],
          additionalProperties: false,
        },
      },
      matched: countSchema,
      scanned: { type: 'integer', minimum: 0 },
      complete: { type: 'boolean' },
      stoppedIn: { type: 'string' },
    },
    required: ['matches', 'matched', 'scanned', 'complete'],
    additionalProperties: false,
  },
} as const;

const DESCRIPTION = 'Screens names and identifiers against the lists the host loaded. Each match carries a score, the reasons for it and the list\'s provenance and version.';

const schema = z.strictObject({
  names: z.array(z.string().min(1).max(256)).max(10).optional(),
  identifiers: z.array(z.strictObject({ kind: z.string().min(1).max(128), value: z.string().min(1).max(256) })).max(10).optional(),
  listIds: z.array(z.string().min(1).max(128)).max(20).optional(),
  threshold: z.number().min(0).max(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export interface ScreenListOptions {
  /** The lists the host loaded and checked, or a function that returns them each time the tool runs. */
  readonly lists: readonly ScreeningList[] | (() => readonly ScreeningList[]);
  /** Matchers to use in place of the package's shipped ones. */
  readonly matchers?: readonly Matcher[];
  /** The comparison budget of one run, fixed by the host and never taken from the model's arguments. The package's default applies when it is not set. */
  readonly maxComparisons?: number;
}

const refused = (code: string): ToolResult => ({ status: 'refused', code });
const notRetrieved = (quality: 'exact' | 'lowerBound', value: number): CountLabel => ({ quality, value, scope: COUNT_SCOPES.notRetrieved });

/** `screen_list`: screens typed names and identifiers against the host's lists. It reads no file and makes no call; what a model may see of its result is the host's to decide. */
export function createScreenListTool(options: ScreenListOptions): ToolImplementation {
  return {
    descriptor: SCREEN_LIST_DESCRIPTOR,
    description: DESCRIPTION,
    schema,
    run: (args) => {
      const input = schema.parse(args);
      const loaded = typeof options.lists === 'function' ? options.lists() : options.lists;
      if (loaded.length === 0) return Promise.resolve(refused(NO_LIST_LOADED_CODE));
      const chosen = input.listIds === undefined ? loaded : loaded.filter((list) => input.listIds?.includes(list.listId) === true);
      if (input.listIds !== undefined && input.listIds.some((id) => !loaded.some((list) => list.listId === id))) return Promise.resolve(refused(LIST_NOT_LOADED_CODE));
      const outcome = screen(chosen, { ...(input.names === undefined ? {} : { names: input.names }), ...(input.identifiers === undefined ? {} : { identifiers: input.identifiers }) }, {
        ...(input.threshold === undefined ? {} : { threshold: input.threshold }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(options.matchers === undefined ? {} : { matchers: options.matchers }),
        ...(options.maxComparisons === undefined ? {} : { maxComparisons: options.maxComparisons }),
      });
      if (!outcome.ok) return Promise.resolve(refused(outcome.code));
      const result = outcome.value;
      const output = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
      const omitted: { code: string; count: CountLabel }[] = [];
      const left = result.matched.quality === 'exact' || result.matched.quality === 'lowerBound' ? result.matched.value - result.matches.length : 0;
      if (left > 0) omitted.push({ code: NOT_RETURNED_CODE, count: notRetrieved(result.complete ? 'exact' : 'lowerBound', left) });
      if (!result.complete) omitted.push({ code: NOT_COMPARED_CODE, count: { quality: 'unknown', scope: COUNT_SCOPES.notRetrieved } });
      return Promise.resolve(omitted.length === 0 ? { status: 'ok', output, citations: [] } : { status: 'partial', output, citations: [], omitted });
    },
  };
}
