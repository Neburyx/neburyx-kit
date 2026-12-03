import { NUMBER_TOKEN, QUOTED, TOKEN } from './patterns.ts';
import { words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { countsCitedElements, elementTypeName, namesType } from './counts.ts';
import { writes } from './differ-same-share.ts';
import { NONE_WORD, NUMBER_TENS, NUMBER_UNITS, noneIsZero, numberWordValue, scaleAfter, scaledValue, withAsciiDigits, wordNumbersIn, writtenValuesOfLine } from './number-forms.ts';

export { NUMBER_TENS, NUMBER_UNITS, numberWordValue };

const normalise = (token: string): string => token.replaceAll(',', '').replace(/^\+/, '');

/**
 * The standalone numbers of a text, with a sign or a leading point when they have one. A word or identifier (a token with a letter or an underscore, whatever digits it holds, such as `W-1` or `123ABC`) is not a
 * number; a token of digits, hyphens, points and commas (a date) is. Digits of any script are read as their ASCII digits. With `scales` a number followed by a scale word is the number it states (`12 thousand` is 12000,
 * `1.2 million` is 1200000, `5 hundred thousand` is 500000, `2 dozen` is 24): `true` for a sentence's own text, and `both` for a line of the text sent, which may hold a title (`12 Thousand Club`) as well as a number: a figure in a
 * quoted title is both the number and the scaled one, and a figure outside the quotes is the scaled one alone. A sentence's quoted texts can be left out of its count-label check, since the name check judges them.
 */
export const numbersIn = (text: string, leaveQuotedOut = false, scales: boolean | 'both' = true): string[] => {
  const source = withAsciiDigits(text).text;
  const open = leaveQuotedOut ? source.replace(QUOTED, (quoted) => ' '.repeat(quoted.length)) : source;
  const plain = open.replace(TOKEN, (token) => (/[\p{L}_]/u.test(token) ? ' '.repeat(token.length) : token));
  // in a line, the figure of a title (`"12 Thousand Club"`) is the number and the scaled one; a figure outside the quotes (`members: 5 million`) is the scaled one alone
  const quoted = scales === 'both' ? [...source.matchAll(QUOTED)].map((found) => [found.index, found.index + found[0].length] as const) : [];
  const out: string[] = [];
  let until = 0;
  for (const found of plain.matchAll(NUMBER_TOKEN)) {
    // a figure that a scale word before it took in (`4 thousand 2 hundred`) is read once
    if (found.index < until) continue;
    const value = normalise(found[0]);
    const end = found.index + found[0].length;
    const scale = scales === false ? undefined : scaleAfter(open.slice(end));
    if (scale !== undefined) until = end + scale.length;
    if (scale === undefined) out.push(value);
    else out.push(...(scales === 'both' && quoted.some(([from, to]) => found.index >= from && found.index < to) ? [value, scaledValue(value, scale)] : [scaledValue(value, scale)]));
  }
  return out;
};

/** The standalone numbers of a count phrase as ASCII digits write them: no digit of another script and no scale word is read, since a phrase is bound to a count by the digits the line holds. */
export const plainNumbersIn = (text: string): string[] => {
  const plain = text.replace(TOKEN, (token) => (/[\p{L}_]/u.test(token) ? ' ' : token));
  return (plain.match(NUMBER_TOKEN) ?? []).map(normalise);
};

/** The standalone numbers of a text with the place each is written in (`index` to `end`: a scale word read with it included, the commas that follow it left out) and the text that follows it, as the sentence wrote it; a word or identifier is blanked to the same length. */
const numberMentionsIn = (text: string): { readonly value: string; readonly after: string; readonly index: number; readonly end: number }[] => {
  const { text: source, from } = withAsciiDigits(text);
  const plain = source.replace(TOKEN, (token) => (/[\p{L}_]/u.test(token) ? ' '.repeat(token.length) : token));
  const out: { value: string; after: string; index: number; end: number }[] = [];
  let until = 0;
  for (const found of plain.matchAll(NUMBER_TOKEN)) {
    if (found.index < until) continue;
    const end = found.index + found[0].length;
    const scale = scaleAfter(source.slice(end));
    const value = normalise(found[0]);
    until = end + (scale?.length ?? 0);
    out.push({ value: scale === undefined ? value : scaledValue(value, scale), after: text.slice(from[until] ?? text.length), index: from[found.index] ?? 0, end: from[scale === undefined ? found.index + found[0].replace(/,+$/u, '').length : until] ?? text.length });
  }
  return out;
};

/**
 * The cardinals written in words, outside quoted text (a quoted title is a name the name check judges), as the digits would give them. One is `counting` when a word that names a type of an element the text sent holds,
 * or a kind (entity, relationship, element), follows at once: the count rule may then verify it against the cited elements. From eleven up every cardinal is a number to verify, and so are zero and a quantity of no
 * stated size (`dozens of vouchers`); the words from one to ten are ordinary words of a sentence (`one of`, `no one`, `two payments`) that no number check reads unless they count. `none` is the number zero in the closed forms of `noneIsZero`
 * (the form `none of the …` only with a cited count that is not known, an estimate or a lower bound) and no number otherwise.
 */
export function writtenNumbersIn(text: string, assembled: CheckedText, cites: readonly string[] = []): { readonly index: number; readonly length: number; readonly value: string; readonly after: string; readonly counting: boolean }[] {
  if (assembled.readWordNumbers === false) return [];
  const ended = [...(assembled.elementEnds?.values() ?? [])].flatMap((ends) => ends.map(([type]) => elementTypeName(`entity ${type}`)));
  const types = assembled.elementTypes === undefined ? [] : [...new Set([...assembled.elementTypes.values()].map(elementTypeName)), ...new Set(ended), 'entity', 'relationship', 'element'];
  const outside = text.replace(QUOTED, (quoted) => ' '.repeat(quoted.length));
  const labelled = citesLabelledCount(cites, assembled);
  const found = [...wordNumbersIn(outside), ...[...outside.matchAll(NONE_WORD)].filter((none) => noneIsZero(outside, none.index, none[0].length, labelled)).map((none) => ({ index: none.index, length: none[0].length, value: '0' }))];
  return found.flatMap((number) => {
    const after = text.slice(number.index + number.length);
    // `no two widgets share an owner`: a pair of the set, not a count of what is cited
    // only the words just before are read: the whole text before each number would make a long reply take time that grows with the square of its length
    const pairwise = /(?<![\p{L}\p{N}_-])(?:no|any)\s+$/iu.test(text.slice(Math.max(0, number.index - 60), number.index));
    const counting = !pairwise && /^\s+\S/u.test(after) && types.some((name) => namesType(after.trimStart(), name));
    const small = /^\d+$/u.test(number.value) && Number(number.value) <= 10 && number.value !== '0';
    return small && !counting ? [] : [{ index: number.index, length: number.length, value: number.value, after, counting }];
  });
}

/** Whether a cited element has a count that is not known, an estimate or a lower bound: a cited key of an unknown count, or a cited line that writes the phrase of one. */
const citesLabelledCount = (cites: readonly string[], assembled: CheckedText): boolean =>
  cites.some((cite) => assembled.unknownCountKeys.has(cite) || assembled.inexactCounts.some((count) => (assembled.lines.get(cite) ?? '').includes(count.phrase)));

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

/**
 * Whether a sentence states the value of an inexact count outside the phrase that labels it: every standalone mention of the value, in digits or in words, must lie inside an occurrence of the phrase, by position. A copy of the phrase
 * elsewhere in the sentence does not excuse a bare `400` (`has 400 rows, at least 400 in all`). Quoted texts are left out, as in the other number checks.
 */
function statesCountBare(text: string, counts: CheckedText['inexactCounts'], written: readonly { readonly index: number; readonly length: number; readonly value: string }[], lines: readonly string[]): boolean {
  // a quoted text that is only a number (`"400"`) is no title for the name check to judge but a bare value, unless a cited line holds that text as the value of a text property (`label: "48"`)
  const bareValue = (quoted: string): boolean => /^"\s*[-+]?[\d,.]+\s*"$/u.test(quoted) && !lines.some((line) => line.includes(quoted));
  const mentions = [...numberMentionsIn(text.replace(QUOTED, (quoted) => (bareValue(quoted) ? quoted : ' '.repeat(quoted.length)))).map((found) => ({ value: found.value, start: found.index, end: found.end })), ...written.map((found) => ({ value: found.value, start: found.index, end: found.index + found.length }))];
  return counts.some((count) => {
    const places: [number, number][] = [];
    for (let at = text.indexOf(count.phrase); count.phrase !== '' && at !== -1; at = text.indexOf(count.phrase, at + 1)) places.push([at, at + count.phrase.length]);
    return mentions.some((found) => found.value === count.value && !places.some(([start, end]) => found.start >= start && found.end <= end));
  });
}

export function numbersHold(sentence: Sentence, assembled: CheckedText, countElements: boolean): boolean {
  // a date or a time that is an exact part of an instant of a cited line is judged with the instant, not as numbers
  const scanned = withoutTemporalParts(sentence.text, sentence.cites.map((cite) => assembled.lines.get(cite) ?? ''));
  const stated = numbersIn(scanned);
  const written = countElements ? writtenNumbersIn(sentence.text, assembled, sentence.cites) : [];
  if (stated.length === 0 && written.length === 0) return true;
  if (sentence.cites.some((cite) => assembled.unknownCountKeys.has(cite))) return false;
  const descriptions = assembled.descriptionKeys;
  const elementCites = descriptions === undefined ? sentence.cites : sentence.cites.filter((cite) => !descriptions.has(cite));
  // a sentence that cites an element holds the numbers of the element lines alone; one that cites only meanings may restate their numbers
  const numberCites = elementCites.length === 0 ? sentence.cites : elementCites;
  const numbers = countElements ? [...numberMentionsIn(scanned), ...written].filter((mention) => !countsCitedElements(mention.value, mention.after, sentence, assembled)).map((mention) => mention.value) : stated;
  const cited = new Set(numberCites.flatMap((cite) => [...numbersIn(assembled.lines.get(cite) ?? '', false, 'both'), ...writtenValuesOfLine(assembled.lines.get(cite) ?? '')]));
  if (!numbers.every((number) => cited.has(number))) return false;
  return !statesCountBare(scanned, assembled.inexactCounts, written, numberCites.map((cite) => assembled.lines.get(cite) ?? ''));
}

/** Whether a sentence states a number for a count that is not known, or the number of an estimated or lower-bound count without the phrase that labels it. */
export function breaksCountRule(sentence: Sentence, assembled: CheckedText): boolean {
  const written = writtenNumbersIn(sentence.text, assembled, sentence.cites);
  if (numbersIn(sentence.text).length === 0 && written.length === 0) return false;
  if (sentence.cites.some((cite) => assembled.unknownCountKeys.has(cite))) return true;
  return statesCountBare(sentence.text, assembled.inexactCounts, written, sentence.cites.map((cite) => assembled.lines.get(cite) ?? ''));
}
