import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText, type RankedProperty } from './index.ts';

interface Item {
  readonly key: string;
  readonly title: string;
  readonly properties: readonly (readonly [key: string, value: string])[];
}

const ITEMS: readonly Item[] = [
  { key: 'n1', title: 'Item A', properties: [['channel', 'north'], ['lane', 'red'], ['tier', 'gold']] },
  { key: 'n2', title: 'Item B', properties: [['channel', 'south'], ['lane', 'blue'], ['tier', 'gold']] },
];

const lines = new Map<string, string>([
  ...ITEMS.map((item): [string, string] => [item.key, `${item.key}: widget: ${item.title}${item.properties.map(([key, value]) => ` | ${key}: "${value}"`).join('')}`]),
  ['s1', 's1: read of widgets: 2 shown · exact'],
]);

const HELD: CheckedText = {
  text: [...lines.values()].join('\n'),
  keys: new Map([...lines.keys()].map((key) => [key, true] as const)),
  lines,
  inexactCounts: [],
  unknownCountKeys: new Set(),
  elementTypes: new Map(ITEMS.map((item) => [item.key, 'entity widget'])),
  elementNames: new Map(ITEMS.map((item) => [item.key, [item.title]])),
  elementEnds: new Map(ITEMS.map((item) => [item.key, [['widget', item.title] as const]])),
  propertyKeys: new Map(ITEMS.map((item) => [item.key, item.properties.map(([key]) => key)])),
  rankedValues: new Map(ITEMS.map((item) => [item.key, item.properties.map(([key, value]): RankedProperty => ({ key, dataClass: 'string', value }))])),
  elementValues: new Map(ITEMS.map((item) => [item.key, item.properties.map(([key, value]) => ({ key, text: value, masked: false }))])),
  readKeys: new Set(['s1']),
  readElements: new Map([['s1', ['n1', 'n2']]]),
};

const outcome = (text: string, cites: readonly string[] = ['n1', 'n2']): string => {
  const judged = judgeSentences([{ text, cites: [...cites] }], HELD);
  return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? 'none');
};

describe('the work limits, shown just under and just over each', () => {
  it('reads a sentence of 4000 characters and removes one of 4001 unread', () => {
    const sentence = (length: number): string => `Ledger A is listed ${'x'.repeat(length - 'Ledger A is listed '.length)}`;
    const held: CheckedText = { text: 'n1: Ledger A (id a1)', keys: new Map([['n1', 'entity']]), lines: new Map([['n1', 'Ledger A (id a1)']]), inexactCounts: [], unknownCountKeys: new Set() };
    expect(sentence(4000)).toHaveLength(4000);
    expect(judgeSentences([{ text: sentence(4000), cites: ['n1'] }], held).kept).toHaveLength(1);
    expect(judgeSentences([{ text: sentence(4001), cites: ['n1'] }], held).rejected).toEqual([{ text: sentence(4001), reason: 'citation' }]);
  });

  it('verifies a sentence with 40 ranking words and removes one with 41, far below the length limit', () => {
    const ranked = (count: number): string => `Ledger A is listed: ${Array.from({ length: count }, () => 'a top').join(', ')}.`;
    const held: CheckedText = {
      text: 'n1 | "ledger" | title: "Ledger A" | id: "n1x" | amountValue: 900',
      keys: new Map([['n1', true]]),
      lines: new Map([['n1', 'n1 | "ledger" | title: "Ledger A" | id: "n1x" | amountValue: 900']]),
      inexactCounts: [],
      unknownCountKeys: new Set(),
      elementTypes: new Map([['n1', 'entity ledger']]),
      elementNames: new Map([['n1', ['Ledger A', 'n1x']]]),
      propertyKeys: new Map([['n1', ['amountValue']]]),
      rankedValues: new Map<string, readonly RankedProperty[]>([['n1', [{ key: 'amountValue', dataClass: 'number', value: '900' }]]]),
    };
    expect(ranked(41).length).toBeLessThan(4000);
    expect(judgeSentences([{ text: ranked(40), cites: ['n1'] }], held).kept).toHaveLength(1);
    expect(judgeSentences([{ text: ranked(41), cites: ['n1'] }], held).rejected).toEqual([{ text: ranked(41), reason: 'comparison' }]);
  });

  it('reads at most 20 statement words of one sentence', () => {
    const said = (count: number): string => `${Array.from({ length: count }, () => 'The lines do not show whether Item A and Item B differ').join('; ')}.`;
    expect(outcome(said(20), ['n1', 'n2', 's1'])).toBe('kept');
    expect(outcome(said(21), ['n1', 'n2', 's1'])).toBe('comparison');
  });

  it('looks at most 20 clauses back for what a statement is about', () => {
    const said = (fillers: number): string => `The tier${', and'.repeat(fillers)}, is the same for Item A and Item B.`;
    expect(outcome(said(0))).toBe('kept');
    expect(outcome(said(19))).toBe('kept');
    expect(outcome(said(20))).toBe('comparison');
    expect(outcome(said(30))).toBe('comparison');
  });

  it('reads at most 20 properties of a list after `differ in`', () => {
    const said = (count: number): string => `Item A and Item B differ in ${Array.from({ length: count }, () => 'channel').join(', ')}.`;
    expect(outcome(said(1))).toBe('kept');
    expect(outcome(said(20))).toBe('kept');
    expect(outcome(said(21))).toBe('comparison');
  });

  it('reads the list after `differ in` and what follows it within 600 characters, more than one item then being removed', () => {
    const said = (rest: number): string => `Item A and Item B differ in channel, lane ${'x'.repeat(rest)}.`;
    // the text after `in` is ` channel, lane ` + the filler + `.`: 16 characters besides the filler
    expect(` channel, lane ${'x'.repeat(584)}.`).toHaveLength(600);
    expect(outcome(said(584))).toBe('kept');
    expect(outcome(said(585))).toBe('comparison');
    expect(outcome('Item A and Item B differ in channel.')).toBe('kept');
  });
});
