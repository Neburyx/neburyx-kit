import { MAX_COUNT_VALUE, compareDateTimes, type CountLabel, type CountScope } from '@neburyx-kit/contracts';
import { AnalysisFaultError } from './errors.ts';

/** An exact count, written within a scope (the input unless the caller says otherwise). */
export const exactCount = (value: number, scope: CountScope = 'input'): CountLabel => ({ quality: 'exact', value, scope });

/**
 * Adds counts of one scope without improving any quality: exact parts give exact, a lower bound with exact or lower-bound parts gives a lower bound,
 * an estimate with exact or estimated parts gives an estimate (with the latest `observedAt`), and a lower bound with an estimate, any unknown part
 * or a sum past the largest whole count gives unknown. A part of another scope throws `AnalysisFaultError` (`mixed-count-scope`).
 */
export function sumCounts(scope: CountScope, parts: readonly CountLabel[]): CountLabel {
  if (parts.some((part) => part.scope !== scope)) throw new AnalysisFaultError('mixed-count-scope', 'counts');
  const known = parts.flatMap((part) => (part.quality === 'unknown' ? [] : [part]));
  if (known.length < parts.length) return { quality: 'unknown', scope };
  const total = known.reduce((sum, part) => sum + part.value, 0);
  const hasBound = known.some((part) => part.quality === 'lowerBound');
  const estimates = known.flatMap((part) => (part.quality === 'estimated' ? [part] : []));
  if (total > MAX_COUNT_VALUE || (hasBound && estimates.length > 0)) return { quality: 'unknown', scope };
  if (hasBound) return { quality: 'lowerBound', value: total, scope };
  if (estimates.length === 0) return exactCount(total, scope);
  const latest = estimates.flatMap((part) => (part.observedAt === undefined ? [] : [part.observedAt])).sort(compareDateTimes).at(-1);
  return latest === undefined ? { quality: 'estimated', value: total, scope } : { quality: 'estimated', value: total, scope, observedAt: latest };
}
