import { words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { numbersIn } from './numbers.ts';
import { scopeOf } from './scope.ts';

/** The superlatives and comparatives the comparison check looks for: fixed lists of the code. "most" and "more than" are on neither: they are ordinary words of a count. */
const SUPERLATIVE = /(?<![\p{L}\p{N}_-])(?:largest|biggest|greatest|smallest|highest|lowest|maximum|minimum)(?![\p{L}\p{N}_-])/iu;

const COMPARATIVE = /(?<![\p{L}\p{N}_-])(?:larger|bigger|greater|smaller|higher|lower)(?![\p{L}\p{N}_-])/iu;

export const ELEMENT_KEY = /^[ner]\d+$/;

const sameKeys = (left: readonly string[], right: readonly string[]): boolean => left.length === right.length && left.every((key) => right.includes(key));

/**
 * A sentence with a word of comparison names the larger or the largest of what it cites, so it may do so only from lines that all show what is compared. It is removed when it cites two or more elements of one type
 * (an entity type, or a relationship type) that do not all hold a value for the same properties, which are read from what the lines were written from and never from their text; and when it names the largest,
 * smallest and the like (a superlative), or cites a single element, while the text sent holds another element of that type that it does not cite, unless it also cites a line of a read that listed the element
 * (which states how many that read returned and did not show). A date does not make a line carry an amount: the properties are compared by their keys.
 */
export function comparedElementsHold(sentence: Sentence, assembled: CheckedText): boolean {
  const superlative = SUPERLATIVE.test(sentence.text);
  if (!superlative && !COMPARATIVE.test(sentence.text)) return true;
  const types = assembled.elementTypes;
  if (types === undefined) return true;
  const cited = new Map<string, string[]>();
  for (const key of new Set(sentence.cites)) {
    const type = ELEMENT_KEY.test(key) ? types.get(key) : undefined;
    if (type !== undefined) cited.set(type, [...(cited.get(type) ?? []), key]);
  }
  const reads = sentence.cites.filter((key) => key.startsWith('s') && assembled.readKeys?.has(key) === true);
  // the types compared are those whose cited lines hold a number the sentence states; with no number stated, those with two or more cited elements; with none of those, every type: an element of another type is context
  const stated = new Set(numbersIn(sentence.text));
  const holdsStated = (keys: readonly string[]): boolean => keys.some((key) => numbersIn(assembled.lines.get(key) ?? '', false, 'both').some((number) => stated.has(number)));
  const byNumber = [...cited].filter(([, keys]) => stated.size > 0 && holdsStated(keys)).map(([type]) => type);
  const byCount = [...cited].filter(([, keys]) => stated.size === 0 && keys.length >= 2).map(([type]) => type);
  const compared = new Set(byNumber.length > 0 ? byNumber : byCount.length > 0 ? byCount : [...cited.keys()]);
  for (const [type, keys] of cited) {
    const [first] = keys;
    if (first === undefined || !compared.has(type)) continue;
    const shown = (key: string): readonly string[] => assembled.propertyKeys?.get(key) ?? [];
    if (keys.length >= 2 && !keys.every((key) => sameKeys(shown(key), shown(first)))) return false;
    if (!superlative && keys.length !== 1) continue;
    const scope = scopeOf(sentence, assembled, type);
    const others = [...types].filter(([key, other]) => ELEMENT_KEY.test(key) && other === type && !keys.includes(key) && (scope === undefined || scope.keys.includes(key)));
    const excused = reads.some((read) => keys.every((key) => assembled.readElements?.get(read)?.includes(key) === true));
    if (others.length > 0 && !excused) return false;
  }
  return true;
}
