import { NUMBER_TOKEN, QUOTED, TOKEN } from './patterns.ts';
import { words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { countsCitedElements, elementTypeName, namesType } from './counts.ts';
import { writes } from './differ-same-share.ts';

const normalise = (token: string): string => token.replaceAll(',', '').replace(/^\+/, '');

/**
 * The standalone numbers of a text, with a sign or a leading point when they have one. A word or identifier (a token with a letter or an underscore, whatever digits it holds, such as `W-1` or `123ABC`) is not a
 * number; a token of digits, hyphens, points and commas (a date) is. A sentence's quoted texts can be left out of its count-label check, since the name check judges them.
 */
export const numbersIn = (text: string, leaveQuotedOut = false): string[] => {
  const plain = (leaveQuotedOut ? text.replace(QUOTED, ' ') : text).replace(TOKEN, (token) => (/[\p{L}_]/u.test(token) ? ' ' : token));
  return (plain.match(NUMBER_TOKEN) ?? []).map(normalise);
};

/** The standalone numbers of a text with the text that follows each; a word or identifier is blanked to the same length, so the positions are those of the sentence. */
const numberMentionsIn = (text: string): { readonly value: string; readonly after: string }[] => {
  const plain = text.replace(TOKEN, (token) => (/[\p{L}_]/u.test(token) ? ' '.repeat(token.length) : token));
  return [...plain.matchAll(NUMBER_TOKEN)].map((found) => ({ value: normalise(found[0]), after: text.slice(found.index + found[0].length) }));
};

export const NUMBER_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];

export const NUMBER_TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const NUMBER_WORD = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:(?:${NUMBER_TENS.join('|')})(?:-(?:${NUMBER_UNITS.slice(1, 10).join('|')}))?|${NUMBER_UNITS.join('|')})(?![\\p{L}\\p{N}_-])`, 'giu');

/** The value of a cardinal written in words, from zero to ninety-nine (`twenty-five` is 25). */
export function numberWordValue(word: string): string {
  const [head = '', unit] = word.toLowerCase().split('-');
  const tens = NUMBER_TENS.indexOf(head);
  return String(tens >= 0 ? (tens + 2) * 10 + (unit === undefined ? 0 : NUMBER_UNITS.indexOf(unit)) : NUMBER_UNITS.indexOf(head));
}

/** The values of the cardinals written in words from eleven up in a line of the text sent, quoted values included: a reply that restates `twenty-five` finds it where the line holds it. */
const writtenValuesOfLine = (line: string): string[] => [...line.matchAll(NUMBER_WORD)].map((found) => numberWordValue(found[0])).filter((value) => Number(value) > 10);

/**
 * The cardinals written in words, outside quoted text (a quoted title is a name the name check judges), as the digits would give them. One is `counting` when a word that names a type of an element the text sent holds,
 * or a kind (entity, relationship, element), follows at once: the count rule may then verify it against the cited elements. From eleven up every cardinal is a number to verify; the words up to ten are ordinary words of
 * a sentence (`one of`, `no one`, `two payments`) that no number check reads unless they count.
 */
export function writtenNumbersIn(text: string, assembled: CheckedText): { readonly index: number; readonly length: number; readonly value: string; readonly after: string; readonly counting: boolean }[] {
  if (assembled.readWordNumbers === false) return [];
  const ended = [...(assembled.elementEnds?.values() ?? [])].flatMap((ends) => ends.map(([type]) => elementTypeName(`entity ${type}`)));
  const types = assembled.elementTypes === undefined ? [] : [...new Set([...assembled.elementTypes.values()].map(elementTypeName)), ...new Set(ended), 'entity', 'relationship', 'element'];
  const outside = text.replace(QUOTED, (quoted) => ' '.repeat(quoted.length));
  return [...outside.matchAll(NUMBER_WORD)].flatMap((found) => {
    const value = numberWordValue(found[0]);
    const after = text.slice(found.index + found[0].length);
    // `no two widgets share an owner`: a pair of the set, not a count of what is cited
    // only the words just before are read: the whole text before each number would make a long reply take time that grows with the square of its length
    const pairwise = /(?<![\p{L}\p{N}_-])(?:no|any)\s+$/iu.test(text.slice(Math.max(0, found.index - 60), found.index));
    const counting = !pairwise && /^\s+\S/u.test(after) && types.some((name) => namesType(after.trimStart(), name));
    return Number(value) <= 10 && !counting ? [] : [{ index: found.index, length: found[0].length, value, after, counting }];
  });
}

export const INSTANT_IN_TEXT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?/gu;

/** A date, a time of day or an instant as a sentence writes it. */
export const TEMPORAL_LITERAL_IN_TEXT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?|\d{4}-\d{2}-\d{2}|(?<![\d:])\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?(?![\d:])/gu;

/** The parts of an instant a sentence may write for it, each an exact part of what the line holds and no rounding: the instant, its date, its time with or without the zone, and its hours and minutes when the seconds are nothing. */
export function partsOfInstant(instant: string): string[] {
  const time = /^(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/u.exec(instant.slice(11));
  if (time === null) return [instant, instant.slice(0, 10)];
  const [, hours = '', minutes = '', seconds = '', fraction = '', zone = ''] = time;
  const parts = [instant, instant.slice(0, 10), instant.slice(11), `${hours}:${minutes}:${seconds}${fraction}`];
  if (fraction === '') parts.push(`${hours}:${minutes}:${seconds}${zone}`, ...(seconds === '00' ? [`${hours}:${minutes}${zone}`, `${hours}:${minutes}`] : []));
  return parts;
}

/** Whether a date, a time or an instant written in a sentence is an exact part of an instant that one of the lines holds. */
export const isTemporalPartOf = (literal: string, lines: readonly string[]): boolean => lines.some((line) => [...line.matchAll(INSTANT_IN_TEXT)].some((found) => partsOfInstant(found[0]).includes(literal)));

/** The sentence with the dates and times it writes as exact parts of the instants of the cited lines blanked to the same length: they are no numbers to find on a line, and positions stay. */
function withoutTemporalParts(text: string, lines: readonly string[]): string {
  return text.replace(TEMPORAL_LITERAL_IN_TEXT, (found) => (isTemporalPartOf(found, lines) ? ' '.repeat(found.length) : found));
}

export function numbersHold(sentence: Sentence, assembled: CheckedText, countElements: boolean): boolean {
  // a date or a time that is an exact part of an instant of a cited line is judged with the instant, not as numbers
  const scanned = withoutTemporalParts(sentence.text, sentence.cites.map((cite) => assembled.lines.get(cite) ?? ''));
  const stated = numbersIn(scanned);
  const written = countElements ? writtenNumbersIn(sentence.text, assembled) : [];
  if (stated.length === 0 && written.length === 0) return true;
  if (sentence.cites.some((cite) => assembled.unknownCountKeys.has(cite))) return false;
  const descriptions = assembled.descriptionKeys;
  const elementCites = descriptions === undefined ? sentence.cites : sentence.cites.filter((cite) => !descriptions.has(cite));
  // a sentence that cites an element holds the numbers of the element lines alone; one that cites only meanings may restate their numbers
  const numberCites = elementCites.length === 0 ? sentence.cites : elementCites;
  const numbers = countElements ? [...numberMentionsIn(scanned), ...written].filter((mention) => !countsCitedElements(mention.value, mention.after, sentence, assembled)).map((mention) => mention.value) : stated;
  const cited = new Set(numberCites.flatMap((cite) => [...numbersIn(assembled.lines.get(cite) ?? ''), ...writtenValuesOfLine(assembled.lines.get(cite) ?? '')]));
  if (!numbers.every((number) => cited.has(number))) return false;
  const standalone = [...numbersIn(scanned, true), ...written.map((number) => number.value)];
  return assembled.inexactCounts.every((count) => !standalone.includes(count.value) || sentence.text.includes(count.phrase));
}

/** Whether a sentence states a number for a count that is not known, or the number of an estimated or lower-bound count without the phrase that labels it. */
export function breaksCountRule(sentence: Sentence, assembled: CheckedText): boolean {
  const written = writtenNumbersIn(sentence.text, assembled);
  if (numbersIn(sentence.text).length === 0 && written.length === 0) return false;
  if (sentence.cites.some((cite) => assembled.unknownCountKeys.has(cite))) return true;
  const standalone = [...numbersIn(sentence.text, true), ...written.map((number) => number.value)];
  return assembled.inexactCounts.some((count) => standalone.includes(count.value) && !sentence.text.includes(count.phrase));
}
