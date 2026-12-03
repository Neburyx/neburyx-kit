import type { MatchReason } from './matchers.ts';

const describe = (reason: MatchReason): string => {
  if (reason.code === 'exact') return 'same value after normalization';
  if (reason.code === 'token-order') return 'same words in another order';
  if (reason.code === 'edit-distance') return `differs by ${String(reason.detail)} ${reason.detail === 1 ? 'character' : 'characters'}`;
  return `matched by ${reason.code}`;
};

/** A short text built from the reason codes and their values only. */
export const explain = (reasons: readonly MatchReason[]): string => reasons.map(describe).join('; ');
