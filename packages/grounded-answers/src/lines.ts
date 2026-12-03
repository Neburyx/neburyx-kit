import { IDENTIFIER_LIKE } from './patterns.ts';

/** Whether a text occurs in another as a whole: not in the middle of a longer word or identifier. */
export const occursWhole = (text: string, inside: string): boolean => inside.includes(text) && new RegExp(`(?<![\\p{L}\\p{N}_-])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'u').test(inside);

/** The words of a text, lower case; a word joined with underscores (`sent_to`) is held whole and in its parts, so that the capitals of `SENT_TO` are found in the text sent. */
export const words = (text: string): Set<string> => new Set((text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).flatMap((word) => (word.includes('_') ? [word, ...word.split('_').filter((part) => part !== '')] : [word])));

export const identifierTokens = (text: string): Set<string> => new Set(text.match(IDENTIFIER_LIKE) ?? []);

const TITLE_AND_ID = /\| title: ("(?:[^"\\]|\\.)*") \| id: ("(?:[^"\\]|\\.)*")/u;

/** The title and the id of an element, as its line of the text sent holds them: strings written as JSON. */
export function titleAndIdOf(line: string): string[] {
  const found = TITLE_AND_ID.exec(line);
  if (found === null) return [];
  return [found[1], found[2]].flatMap((quoted) => {
    try {
      const value: unknown = JSON.parse(quoted ?? '');
      return typeof value === 'string' && value !== '' ? [value] : [];
    } catch {
      return [];
    }
  });
}

const TYPE_LINE = /^m\d+: (?:entity|relationship) type (.+?): "/u;

/** The name of the type an `m` line is about: the type's own name is a name and not a verdict word, as an element's title is; the words of its description are not exempt. */
export const typeNameOf = (line: string): string[] => {
  const found = TYPE_LINE.exec(line);
  return found?.[1] === undefined ? [] : [found[1]];
};
