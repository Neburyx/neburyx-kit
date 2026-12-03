import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText, type RankedProperty, type RemovalReason, type Sentence } from './index.ts';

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
});

const RANKED: CheckedText = (() => {
  const keys = ['n1', 'n2', 'n3'];
  const names = ['Ledger A', 'Ledger B', 'Ledger C'];
  const values = ['900', '10', '75'];
  const lines = new Map<string, string>(keys.map((id, index) => [id, `${id} | "ledger" | title: "${names[index]}" | id: "${id}x" | amountValue: ${values[index]}`]));
  return {
    text: [...lines.values()].join('\n'),
    keys: new Map(keys.map((id) => [id, true])),
    lines,
    inexactCounts: [],
    unknownCountKeys: new Set(),
    elementTypes: new Map(keys.map((id) => [id, 'entity ledger'])),
    elementNames: new Map(keys.map((id, index) => [id, [names[index] ?? '', `${id}x`]])),
    propertyKeys: new Map(keys.map((id) => [id, ['amountValue']])),
    rankedValues: new Map<string, readonly RankedProperty[]>(keys.map((id, index) => [id, [{ key: 'amountValue', dataClass: 'number', value: values[index] ?? '' }]])),
  };
})();
const ALL = ['n1', 'n2', 'n3'];
const reasonOfRanked = (text: string): RemovalReason | 'kept' => reasonsOf([{ text, cites: ALL }], RANKED)[0] ?? 'kept';

describe('adjacent stages, each failure shown alone and then both together', () => {
  const COMPARISON = 'Ledger B has the top amountValue, 10.';
  const SUPPORT = 'No ledger is shown for Ledger A';

  it('removes the sentence that fails only the comparison chain, and the one that fails only the support, each with its own reason', () => {
    expect(reasonOfRanked(COMPARISON)).toBe('comparison');
    expect(reasonOfRanked(`${SUPPORT}.`)).toBe('citation');
    expect(reasonOfRanked('Ledger A has the top amountValue, 900.')).toBe('kept');
  });

  it('gives the reason of the comparison chain to a sentence that fails it and the support', () => {
    expect(reasonOfRanked(`${SUPPORT}, and ${COMPARISON}`)).toBe('comparison');
  });

  it('gives the number reason to a sentence that fails the numbers and the comparison chain, and to one that fails the numbers and the support', () => {
    expect(reasonOfRanked('Ledger B has the top amountValue, 777.')).toBe('number');
    expect(reasonOfRanked('Ledger A is listed with 777 rows.')).toBe('number');
    expect(reasonOfRanked(`${SUPPORT}, with 777 rows.`)).toBe('number');
  });

  it('gives the support reason to a sentence that fails the support and the names, and the comparison reason to one that fails the comparison chain and the names', () => {
    expect(reasonOfRanked('Ledger Zed is listed.')).toBe('name');
    expect(reasonOfRanked('No ledger is shown for Ledger Zed.')).toBe('citation');
    expect(reasonOfRanked('No ledger is shown for Ledger Zed, and Ledger B has the top amountValue, 10.')).toBe('comparison');
  });
});

describe('a sentence that rests on what is left of a removed one', () => {
  const sequence = (texts: readonly string[]): readonly (RemovalReason | 'kept')[] => reasonsOf(texts.map((text) => ({ text, cites: ALL })), RANKED);

  it('takes the reason of the sentence before it when its own checks pass', () => {
    expect(sequence(['Ledger A has 7311 rows.', 'The rest are listed too.'])).toEqual(['number', 'number']);
    expect(sequence(['Ledger A is guilty.', 'The rest are listed too.'])).toEqual(['verdict', 'citation']);
  });

  it('keeps its own reason when its own checks fail, whatever the sentence before it was removed for', () => {
    expect(sequence(['Ledger A has 7311 rows.', 'The rest are Ledger Zed.'])).toEqual(['number', 'name']);
    expect(sequence(['Ledger A has 7311 rows.', 'The rest have the top amountValue, 10.'])).toEqual(['number', 'comparison']);
    expect(sequence(['Ledger A is guilty.', 'The rest have 7311 rows.'])).toEqual(['verdict', 'number']);
    expect(sequence(['Ledger Zed is listed.', 'The rest have 7311 rows.'])).toEqual(['name', 'number']);
  });

  it('is judged on its own when the sentence before it was kept', () => {
    expect(sequence(['Ledger A is listed.', 'Ledger A has 7311 rows.', 'The rest are listed too.'])).toEqual(['kept', 'number', 'number']);
    expect(sequence(['Ledger A has 7311 rows.', 'Ledger A is listed.', 'The rest are listed too.'])).toEqual(['number', 'kept', 'kept']);
  });
});
