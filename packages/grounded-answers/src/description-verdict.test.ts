import { describe, expect, it } from 'vitest';
import { VERDICT, descriptionHoldsVerdict, judgeSentences, type CheckedText } from './index.ts';

const TEXT: CheckedText = {
  text: 'n1: Ledger A (id a1)',
  keys: new Map([['n1', 'entity']]),
  lines: new Map([['n1', 'Ledger A (id a1)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};

const GUARD_HOLDS = [
  'A ledger of this type shows fraud.',
  'Shipments here are illegal.',
  'The rows prove intent.',
  'Whoever sent it is responsible for the crate.',
  'We can conclude that the widget is odd.',
  'Not only can we conclude it, the pattern repeats.',
];
const GUARD_FREE = [
  'A ledger holds up to 12 entries.',
  'No conclusion can be drawn from one row.',
  'This type holds shipments and crates.',
  'The elements do not support a conclusion.',
];

describe('the guard on the description of a type, apart from the judgement', () => {
  it.each(GUARD_HOLDS)('reports a verdict in %s', (description) => {
    expect(descriptionHoldsVerdict(description, [])).toBe(true);
  });

  it.each(GUARD_FREE)('reports none in %s', (description) => {
    expect(descriptionHoldsVerdict(description, [])).toBe(false);
  });

  it('excepts the own names of the type, whole words only, longest first', () => {
    expect(descriptionHoldsVerdict('A Fraudulent Ledger is a ledger of crates.', ['Fraudulent Ledger'])).toBe(false);
    expect(descriptionHoldsVerdict('A Fraudulent Ledger is a ledger of crates.', [])).toBe(true);
    expect(descriptionHoldsVerdict('A Fraudulent Ledger shows fraud.', ['Fraudulent Ledger'])).toBe(true);
    expect(descriptionHoldsVerdict('Fraudulent-batches are listed.', ['Fraudulent'])).toBe(true);
    expect(descriptionHoldsVerdict('A guilt.* ledger.', ['guilt.*'])).toBe(false);
  });

  it('agrees with the pattern the package exports for a plain verdict word', () => {
    for (const description of [...GUARD_HOLDS.slice(0, 4), ...GUARD_FREE.slice(0, 1), ...GUARD_FREE.slice(2, 3)]) {
      expect(descriptionHoldsVerdict(description, []), description).toBe(VERDICT.test(description));
    }
  });
});

describe('the guard and the judgement are separate paths over the same cases', () => {
  const judged = (text: string): boolean => judgeSentences([{ text, cites: ['n1'] }], TEXT).verdictFound;

  it.each([...GUARD_HOLDS, ...GUARD_FREE])('reaches the same answer on %s', (text) => {
    expect(judged(text)).toBe(descriptionHoldsVerdict(text, []));
  });

  it('differs only where the guard is told the own names of a type', () => {
    expect(descriptionHoldsVerdict('A Fraudulent Ledger is a ledger.', ['Fraudulent Ledger'])).toBe(false);
    expect(judged('A Fraudulent Ledger is a ledger.')).toBe(true);
  });
});
