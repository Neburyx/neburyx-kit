import { COUNT_SCOPES, SKIP_CODES, type CountLabel, type SkipCode } from '@neburyx-kit/contracts';
import type { AlgorithmContext, PresentValue, PreparedEdge, TimeSpan, ValueOwner } from './algorithm.ts';
import { isCut } from './values.ts';

export interface SkippedEntry {
  readonly code: SkipCode;
  readonly count: CountLabel;
}

export interface SkipLedger {
  readonly read: AlgorithmContext['read'];
  /** One entry per code that was hit, in the order of the contract's codes. */
  entries(): SkippedEntry[];
}

/** Counts each skipped read once, however often it is read again. */
export function createSkipLedger(): SkipLedger {
  const seen = new Map<SkipCode, Set<string>>();
  const skip = (code: SkipCode, at: string): void => {
    const keys = seen.get(code) ?? new Set<string>();
    keys.add(at);
    seen.set(code, keys);
  };
  const read: AlgorithmContext['read'] = {
    value(owner: ValueOwner, key: string): PresentValue | undefined {
      const value = owner.values?.find((candidate) => candidate.key === key);
      if (value === undefined) return undefined;
      if (value.state === 'present' && !isCut(value)) return value;
      // a text cut to a limit is only the start of the real value, so the whole value is unavailable
      skip(value.state === 'masked' ? 'masked-value' : 'unavailable-value', JSON.stringify([owner.id, key]));
      return undefined;
    },
    time(edge: PreparedEdge): TimeSpan | undefined {
      const first = 'memberCount' in edge ? edge.observedFirst : edge.observedAt;
      const last = 'memberCount' in edge ? edge.observedLast : edge.observedAt;
      if (first !== undefined && last !== undefined) return { first, last };
      skip('missing-time', edge.id);
      return undefined;
    },
  };
  return {
    read,
    entries: () => SKIP_CODES.flatMap((code) => (seen.has(code) ? [{ code, count: { quality: 'exact', value: seen.get(code)?.size ?? 0, scope: COUNT_SCOPES.input } }] : [])),
  };
}
