import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText, type RemovalReason, type Sentence } from './index.ts';

const TEXT: CheckedText = {
  text: 'n1: Ledger A (id a1)\nn2: Ledger B (id b2)',
  keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
  lines: new Map([['n1', 'Ledger A (id a1)'], ['n2', 'Ledger B (id b2)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};
const reasonsOf = (sentences: readonly Sentence[], text: CheckedText = TEXT): readonly (RemovalReason | 'kept')[] => {
  const judged = judgeSentences(sentences, text);
  return sentences.map((each) => judged.rejected.find((rejected) => rejected.text === each.text)?.reason ?? 'kept');
};

describe('the order of the checks, shown by a sentence that fails two stages', () => {
  it.each<[string, Sentence, RemovalReason]>([
    ['length before verdict', { text: `Ledger B is guilty. ${'x'.repeat(4000)}`, cites: ['n2'] }, 'citation'],
    ['verdict before the inline key', { text: 'Ledger B is guilty, see n2.', cites: ['n2'] }, 'verdict'],
    ['the inline key before the missing citation', { text: 'n2 describes value sent to n1.', cites: [] }, 'key'],
    ['the missing citation before the numbers', { text: 'Ledger A has 7311 rows.', cites: [] }, 'citation'],
    ['the numbers before the comparison', { text: 'Ledger A has 7311 rows, the most of any.', cites: ['n1'] }, 'number'],
    ['the numbers before the names', { text: 'Ledger Zed has 7311 rows.', cites: ['n1'] }, 'number'],
    ['the names last', { text: 'Ledger Zed is listed.', cites: ['n1'] }, 'name'],
  ])('%s', (_label, sentence, reason) => {
    expect(reasonsOf([sentence])).toEqual([reason]);
  });

  it('keeps a sentence that passes every stage', () => {
    expect(reasonsOf([{ text: 'Ledger A is listed.', cites: ['n1'] }])).toEqual(['kept']);
  });

  it('removes a sentence that rests on what is left of a removed set, with the reason of the removed one', () => {
    expect(reasonsOf([{ text: 'Ledger A has 7311 rows.', cites: ['n1'] }, { text: 'The rest are listed too.', cites: ['n1'] }])).toEqual(['number', 'number']);
  });

  it('checks the comparison chain before the support a statement needs, with the support failing as a citation', () => {
    expect(reasonsOf([{ text: 'No ledger is shown for Ledger A.', cites: ['n1'] }])).toEqual(['citation']);
  });
});
