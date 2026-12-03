import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText } from './index.ts';

/**
 * Behaviours of the reading rules that the engine shares with the product it was extracted from and that are known to be wrong or narrower than they should be. Each row records what the engine does today, so that the
 * change that corrects the rules in both engines flips the row on purpose. The package README lists each of them under its known limits.
 */
const verdictOf = (text: string, cites: readonly string[], over: CheckedText): string => {
  const judged = judgeSentences([{ text, cites: [...cites] }], over);
  return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? '?');
};

const line = (members: string): string => `p1 | "Voucher" | title: "P" | id: "p1x" | members: ${members}`;
const held = (members: string, over: Partial<CheckedText> = {}): CheckedText => ({
  text: line(members),
  keys: new Map([['p1', true]]),
  lines: new Map([['p1', line(members)]]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
  elementTypes: new Map([['p1', 'entity Voucher']]),
  ...over,
});
const unknown = held('not known', { unknownCountKeys: new Set(['p1']) });

describe('known limit: a figure before lakh or crore is read as the figure alone', () => {
  it('keeps the figure where a line holds it and removes it under a count that is not known', () => {
    for (const form of ['1 lakh', '1 crore']) {
      expect(verdictOf(`The members figure is ${form}.`, ['p1'], held('1'))).toBe('kept');
      expect(verdictOf(`The members figure is ${form}.`, ['p1'], unknown)).toBe('count');
    }
  });
});
