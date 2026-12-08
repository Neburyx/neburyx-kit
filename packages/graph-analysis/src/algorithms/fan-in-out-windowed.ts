import { INSTANT_PATTERN, MAX_COUNT_VALUE, compareDateTimes, type CountLabel, type JsonObject } from '@neburyx-kit/contracts';
import type { AnalysisInput, CooperativeAlgorithm, TimeSpan } from '../algorithm.ts';
import { exactCount } from '../counts.ts';
import { FAN_DIRECTIONS, findFans, readFanSettings } from './fan-core.ts';
import { lastOfEachKey, readWindow } from './window.ts';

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

type Window = { readonly start?: string; readonly end?: string };

const inside = (instant: string, window: Window): boolean =>
  (window.start === undefined || compareDateTimes(instant, window.start) >= 0) && (window.end === undefined || compareDateTimes(instant, window.end) <= 0);

/**
 * What a folded edge whose members were not all read adds inside the window, from its first and last observed times, each a real relationship: nothing when
 * the span misses the window or the edge counts no member; its member count when the whole span is inside and that count is exact or at least one, otherwise
 * at least one; at least one when only its first or its last is inside; and an unknown number when the span reaches past both ends of the window, since none
 * of its relationships may fall inside. A total is never split.
 */
export function foldedInWindow(span: TimeSpan, memberCount: CountLabel, window: Window): CountLabel | undefined {
  if (memberCount.quality === 'exact' && memberCount.value === 0) return undefined;
  if ((window.start !== undefined && compareDateTimes(span.last, window.start) < 0) || (window.end !== undefined && compareDateTimes(span.first, window.end) > 0)) return undefined;
  const first = inside(span.first, window);
  const last = inside(span.last, window);
  const atLeastOne: CountLabel = { quality: 'lowerBound', value: 1, scope: 'members' };
  if (first && last) return memberCount.quality === 'exact' || (memberCount.quality === 'lowerBound' && memberCount.value >= 1) ? memberCount : atLeastOne;
  if (first || last) return atLeastOne;
  return { quality: 'unknown', scope: 'members' };
}

/**
 * Like `fan_in_out`, but a link counts only when its own `observedAt` is inside the window. A folded edge with complete member data counts through its
 * listed members, so the runner is asked for them; one without is counted by its observed span (`foldedInWindow`). An edge with no time is not counted
 * and is reported as `missing-time`.
 */
export const fanInOutWindowed: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: FAN_IN_OUT_WINDOWED_NAME,
  version: '1.1.0',
  settingsSchema: fanInOutWindowedSettingsSchema,
  needsMemberData: true,
  foldedBySpan: true,
  run: (input: AnalysisInput, settings, context) => {
    const { start, end } = readWindow(settings);
    if (start !== undefined && end !== undefined && compareDateTimes(start, end) > 0) return Promise.resolve({ findings: [] });
    return findFans({ ...input, edges: lastOfEachKey(input.edges) }, readFanSettings(settings), context, (edge, readContext) => {
      const span = readContext.read.time(edge);
      if (span === undefined) return undefined;
      if ('memberCount' in edge) return foldedInWindow(span, edge.memberCount, { ...(start === undefined ? {} : { start }), ...(end === undefined ? {} : { end }) });
      if (start !== undefined && compareDateTimes(span.first, start) < 0) return undefined;
      if (end !== undefined && compareDateTimes(span.first, end) > 0) return undefined;
      return exactCount(1, 'members');
    });
  },
};
