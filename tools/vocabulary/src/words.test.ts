import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findWords, parseWordList, splitIdentifier } from './words.ts';

const entries = parseWordList(readFileSync(new URL('../../../config/domain-words.txt', import.meta.url), 'utf8'));
const single = entries.find((entry) => !entry.includes('_')) ?? '';
const compound = entries.find((entry) => entry.includes('_')) ?? '';
const camel = (entry: string): string => entry.split('_').map((part, index) => (index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1))).join('');
const capital = (entry: string): string => entry.charAt(0).toUpperCase() + entry.slice(1);

describe('splitting an identifier', () => {
  it('splits snake, kebab and camel case into lower-case words', () => {
    expect(splitIdentifier('some_snake-name')).toEqual(['some', 'snake', 'name']);
    expect(splitIdentifier('someCamelName')).toEqual(['some', 'camel', 'name']);
    expect(splitIdentifier('HTTPServer')).toEqual(['http', 'server']);
  });
});

describe('finding listed words', () => {
  it('finds a single word in any case and as part of an identifier', () => {
    for (const text of [single, capital(single), single.toUpperCase(), `${single}Id`, `get_${single}`, `the ${single} here`]) {
      expect(findWords(text, entries).map((found) => found.entry)).toContain(single);
    }
  });

  it('finds a compound entry written as one identifier in every style', () => {
    for (const text of [compound, camel(compound), capital(camel(compound)), compound.toUpperCase(), compound.replaceAll('_', '-').toUpperCase()]) {
      expect(findWords(text, entries).map((found) => found.entry)).toContain(compound);
    }
  });

  it('does not find a compound entry written as separate words in prose', () => {
    expect(findWords(compound.replaceAll('_', ' '), [compound])).toEqual([]);
  });

  it('does not find a listed word inside a longer word', () => {
    expect(findWords(`${single}al ${single}s un${single}`, [single])).toEqual([]);
  });

  it('reports the line number of each finding', () => {
    expect(findWords(`clean\nline with ${single}\nclean`, entries)).toEqual([{ line: 2, entry: single }]);
  });
});
