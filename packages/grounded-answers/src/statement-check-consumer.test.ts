import { describe, expect, it } from 'vitest';
import { judgeSentences, lengthLimitCheck, runStatementCheckContract, type CheckedText, type Sentence } from '@neburyx-kit/grounded-answers';

const TEXT: CheckedText = {
  text: 'n1: Crate A (id a1)\nn2: Crate B (id b2)',
  keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
  lines: new Map([['n1', 'Crate A (id a1)'], ['n2', 'Crate B (id b2)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};
const SENTENCES: readonly Sentence[] = [
  { text: 'Crate A is listed.', cites: ['n1'] },
  { text: 'Crate A has 4821 items.', cites: ['n1'] },
  { text: 'Crate B is deliberate.', cites: ['n2'] },
  { text: 'Crate A is listed (n1).', cites: ['n1'] },
  { text: 'n1 describes value sent to n2.', cites: ['n1'] },
  { text: 'Crate A is listed.', cites: ['n9'] },
  { text: 'The rest are listed too.', cites: ['n1'] },
  { text: 'Crate Zed is listed.', cites: ['n1'] },
];

describe('a consumer of the package by its name', () => {
  it('gets the same judgement with no options, with an empty list of checks and with a check that refuses nothing', () => {
    const bare = judgeSentences(SENTENCES, TEXT);
    expect(judgeSentences(SENTENCES, TEXT, { statementChecks: [] })).toEqual(bare);
    expect(judgeSentences(SENTENCES, TEXT, { statementChecks: [{ name: 'none', reason: 'name', refuses: () => false }] })).toEqual(bare);
    expect(bare.rejected.map((each) => each.reason)).toEqual(['number', 'verdict', 'key', 'citation', 'name']);
  });

  it('runs the shipped contract cases against the sample check', () => {
    expect(runStatementCheckContract(lengthLimitCheck(30))).toBeGreaterThan(5);
  });
});
