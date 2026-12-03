import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { judgeSentences, REMOVAL_REASONS, type CheckedText } from './index.ts';

const TEXT: CheckedText = {
  text: 'n1: Ledger A (id a1)\nn2: Ledger B (id b2)',
  keys: new Map<string, unknown>([['n1', 'entity'], ['n2', 'entity'], ['t1', true]]),
  lines: new Map([['n1', 'Ledger A (id a1)'], ['n2', 'Ledger B (id b2)'], ['t1', 't1: Fan-in: many sources send value to one receiver.']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
  readKeys: new Set(['t1']),
};

const judge = (text: string, cites: string[]) => judgeSentences([{ text, cites }], TEXT);

describe('the citation rule', () => {
  it('removes a sentence that cites no key', () => {
    const judged = judge('Ledger A is listed.', []);
    expect(judged.kept).toEqual([]);
    expect(judged.removed).toBe(1);
    expect(judged.rejected).toEqual([{ text: 'Ledger A is listed.', reason: 'citation' }]);
  });

  it('removes a sentence that cites a key the text does not hold', () => {
    const judged = judge('Ledger A is listed.', ['n9']);
    expect(judged.rejected).toEqual([{ text: 'Ledger A is listed.', reason: 'citation' }]);
    expect(judged.removed).toBe(1);
  });

  it('removes a sentence when only one of its keys is held', () => {
    expect(judge('Ledger A is listed.', ['n1', 'n9']).removed).toBe(1);
  });

  it('keeps a sentence that cites only keys the text holds, with nothing else removed', () => {
    const judged = judgeSentences([{ text: 'Ledger A is listed.', cites: ['n1'] }, { text: 'Ledger B is listed.', cites: ['n9'] }], TEXT);
    expect(judged.kept).toEqual([{ text: 'Ledger A is listed.', cites: ['n1'] }]);
    expect(judged.removed).toBe(1);
    expect(judged.keysStripped).toBe(0);
    expect(judged.keysRemoved).toBe(0);
    expect(judged.verdictFound).toBe(false);
  });
});

describe('the longest sentence', () => {
  const long = (length: number): string => `Ledger A is listed${' and'.repeat(length)}.`.slice(0, length);

  it('removes a sentence over 4000 characters with the reason citation, whatever it cites', () => {
    const text = long(4001);
    expect(text).toHaveLength(4001);
    expect(judge(text, ['n1']).rejected).toEqual([{ text, reason: 'citation' }]);
  });

  it('keeps a sentence of exactly 4000 characters and judges the others as usual', () => {
    const text = long(4000);
    const judged = judgeSentences([{ text, cites: ['n1'] }, { text: 'Ledger B is listed.', cites: ['n2'] }], TEXT);
    expect(judged.kept).toHaveLength(2);
  });

  it('removes an over-long sentence before it reads its keys', () => {
    const text = `${long(4000)} (n1)`;
    expect(judge(text, ['n1']).rejected).toEqual([{ text, reason: 'citation' }]);
    expect(judge(text, ['n1']).keysRemoved).toBe(0);
  });
});

describe('a key written in the text of a sentence', () => {
  it('takes a key in brackets out of the shown text and counts the sentence once', () => {
    const judged = judge('Ledger A is listed (n1).', ['n1']);
    expect(judged.kept).toEqual([{ text: 'Ledger A is listed.', cites: ['n1'] }]);
    expect(judged.keysStripped).toBe(1);
  });

  it('takes a list of keys and several groups out and counts the sentence once', () => {
    const judged = judge('Ledger A (n1) and Ledger B [n2, n1] are listed (n1 and n2).', ['n1', 'n2']);
    expect(judged.kept[0]?.text).toBe('Ledger A and Ledger B are listed.');
    expect(judged.keysStripped).toBe(1);
  });

  it('removes a sentence that writes a held key where a name stands', () => {
    const judged = judge('n1 describes value sent to n2.', ['n1', 'n2']);
    expect(judged.rejected).toEqual([{ text: 'n1 describes value sent to n2.', reason: 'key' }]);
    expect(judged.keysRemoved).toBe(1);
    expect(judged.keysStripped).toBe(0);
  });

  it('removes a sentence that is only a key group, with nothing stripped counted', () => {
    const judged = judge('(n1)', ['n1']);
    expect(judged.rejected).toEqual([{ text: '(n1)', reason: 'key' }]);
    expect(judged.keysRemoved).toBe(1);
  });

  it('removes a sentence with no letter left even when nothing was stripped', () => {
    expect(judge('12 34', ['n1']).rejected).toEqual([{ text: '12 34', reason: 'key' }]);
  });

  it('leaves a group that holds a key the text does not hold in the sentence, where the name check then removes it', () => {
    const judged = judge('Ledger A is listed (n1, n9).', ['n1']);
    expect(judged.kept).toEqual([]);
    expect(judged.rejected).toEqual([{ text: 'Ledger A is listed (n1, n9).', reason: 'name' }]);
    expect(judged.keysStripped).toBe(0);
  });

  it('takes a key of a typology line out as it does for an element, and removes the sentence that writes it as a name', () => {
    const stripped = judge('A fan-in is many sources sending value to one receiver (t1).', ['t1']);
    expect(stripped.kept).toEqual([{ text: 'A fan-in is many sources sending value to one receiver.', cites: ['t1'] }]);
    expect(stripped.keysStripped).toBe(1);
    const written = judge('t1 describes many sources sending value to one receiver.', ['t1']);
    expect(written.kept).toEqual([]);
    expect(written.keysRemoved).toBe(1);
  });
});

describe('the public entry', () => {
  it('lists the ten reasons the model is told', () => {
    expect([...REMOVAL_REASONS]).toEqual(['verdict', 'key', 'citation', 'number', 'count', 'comparison', 'name', 'label', 'cell', 'row']);
  });
});

describe('the production sources', () => {
  const folder = fileURLToPath(new URL('.', import.meta.url));
  const production = readdirSync(folder).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));

  it('read no environment variable', () => {
    expect(production.length).toBeGreaterThan(0);
    for (const name of production) expect(readFileSync(`${folder}${name}`, 'utf8'), name).not.toMatch(/process\s*\.\s*env|import\.meta\.env|process\s*\[\s*['"]env['"]\s*\]/);
  });
});
