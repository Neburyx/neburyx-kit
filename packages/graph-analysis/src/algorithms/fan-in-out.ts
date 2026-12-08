import { MAX_COUNT_VALUE, type JsonObject } from '@neburyx-kit/contracts';
import type { CooperativeAlgorithm } from '../algorithm.ts';
import { FAN_DIRECTIONS, findFans, readFanSettings } from './fan-core.ts';

export const FAN_IN_OUT_NAME = 'fan_in_out';

export const fanInOutSettingsSchema: JsonObject = {
  type: 'object',
  properties: {
    minLinks: { type: 'integer', minimum: 1, maximum: MAX_COUNT_VALUE },
    direction: { type: 'string', enum: [...FAN_DIRECTIONS] },
    linkRole: { type: 'string', minLength: 1 },
  },
  required: ['minLinks'],
  additionalProperties: false,
};

/** The nodes with at least `minLinks` incoming or outgoing links, folded edges kept whole and counted by their member count. */
export const fanInOut: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: FAN_IN_OUT_NAME,
  version: '1.1.0',
  settingsSchema: fanInOutSettingsSchema,
  run: (input, settings, context) =>
    findFans(input, readFanSettings(settings), context, (edge) => {
      if (!('memberCount' in edge)) return edge.multiplicity;
      return edge.memberCount.quality === 'exact' && edge.memberCount.value === 0 ? undefined : edge.memberCount;
    }),
};
