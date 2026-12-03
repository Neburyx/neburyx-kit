import { INSTANT_PATTERN, MAX_COUNT_VALUE, compareDateTimes, isValidInstant, type JsonObject } from '@neburyx-kit/contracts';
import type { AnalysisInput, CooperativeAlgorithm, PreparedEdge } from '../algorithm.ts';
import { AnalysisRequestError } from '../errors.ts';
import { exactCount } from '../counts.ts';
import { FAN_DIRECTIONS, findFans, readFanSettings } from './fan-core.ts';

export const FAN_IN_OUT_WINDOWED_NAME = 'fan_in_out_windowed';

export const fanInOutWindowedSettingsSchema: JsonObject = {
  type: 'object',
  properties: {
    minLinks: { type: 'integer', minimum: 1, maximum: MAX_COUNT_VALUE },
    direction: { type: 'string', enum: [...FAN_DIRECTIONS] },
    linkRole: { type: 'string', minLength: 1 },
    windowStart: { type: 'string', pattern: INSTANT_PATTERN },
    windowEnd: { type: 'string', pattern: INSTANT_PATTERN },
  },
  required: ['minLinks'],
  anyOf: [{ required: ['windowStart'] }, { required: ['windowEnd'] }],
  additionalProperties: false,
};

/** The window of the settings, each bound checked to name a day that exists. A bound the settings leave out is open. */
function readWindow(settings: JsonObject): { start?: string; end?: string } {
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
function lastOfEachKey(edges: readonly PreparedEdge[]): PreparedEdge[] {
  return edges.filter((edge, index) => edges[index + 1]?.id !== edge.id);
}

/**
 * Like `fan_in_out`, but a link counts only when its own `observedAt` is inside the window, and a folded edge counts through its listed members,
 * so the runner is asked for them. An edge with no time of its own is not counted and is reported as `missing-time`.
 */
export const fanInOutWindowed: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: FAN_IN_OUT_WINDOWED_NAME,
  version: '1.0.0',
  settingsSchema: fanInOutWindowedSettingsSchema,
  needsMemberData: true,
  run: (input: AnalysisInput, settings, context) => {
    const { start, end } = readWindow(settings);
    if (start !== undefined && end !== undefined && compareDateTimes(start, end) > 0) return Promise.resolve({ findings: [] });
    return findFans({ ...input, edges: lastOfEachKey(input.edges) }, readFanSettings(settings), context, (edge, readContext) => {
      if ('memberCount' in edge) return undefined;
      const span = readContext.read.time(edge);
      if (span === undefined) return undefined;
      if (start !== undefined && compareDateTimes(span.first, start) < 0) return undefined;
      if (end !== undefined && compareDateTimes(span.first, end) > 0) return undefined;
      return exactCount(1, 'members');
    });
  },
};
