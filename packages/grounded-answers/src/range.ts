import { writes } from './differ-same-share.ts';
import { INSTANT_IN_TEXT, TEMPORAL_LITERAL_IN_TEXT, partsOfInstant } from './numbers.ts';
import { ASTRAL_DIGIT, asciiDigitsInPlace, foldScales, wordNumbersIn } from './number-forms.ts';
import { ORDERED_CLASSES, TIME_CLASSES, compareValues, decimalKey, temporalKey } from './ordered.ts';
import { type CheckedText, type RankedProperty, type Sentence } from './types.ts';
import { citedElements, escapeRegex, flatten, termIn, typesSent } from './absence.ts';

const RANGE_LITERAL = '(?:\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,9})?(?:Z|[+-]\\d{2}:\\d{2})?|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,9})?)?(?:Z|[+-]\\d{2}:\\d{2})?|[-+]?\\d[\\d,]*(?:\\.\\d+)?)';

const RANGE = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:between|from)\\s+["“]?(${RANGE_LITERAL})["”]?\\s+(?:and|to)\\s+["“]?(${RANGE_LITERAL})["”]?(?![\\p{L}\\p{N}_-])`, 'iu');

/** The instant of a class that a line holds as the value whose key is `value`: the text the line writes for it. */
const instantOfLine = (line: string, dataClass: string, value: string): string | undefined =>
  [...line.matchAll(dataClass === 'date' ? /\d{4}-\d{2}-\d{2}(?![\dT])/gu : INSTANT_IN_TEXT)].map((found) => found[0]).find((instant) => temporalKey(dataClass, instant) === value);

/** The text of a sentence with the end of a range that is written in words (`between 3 and nine`) written in digits when the other end is in digits; `unreadable` when that end is a size no line holds (`between 3 and dozens`). A range with both ends in words is left as it is. */
function mixedRangeEnds(text: string): { readonly text: string; readonly unreadable: boolean } {
  const quote = '["“]?';
  const digitEnd = '[-+]?\\d[\\d,]*(?:\\.\\d+)?';
  const opening = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:between|from)\\s+${quote}$`, 'iu');
  const joining = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:between|from)\\s+${quote}${digitEnd}["”]?\\s+(?:and|to)\\s+${quote}$`, 'iu');
  let out = text;
  let unreadable = false;
  for (const spoken of wordNumbersIn(text).reverse()) {
    const before = out.slice(0, spoken.index);
    const after = out.slice(spoken.index + spoken.length);
    const left = opening.test(before) && new RegExp(`^["”]?\\s+(?:and|to)\\s+${quote}${digitEnd}(?![\\p{L}\\p{N}_-])`, 'u').test(after);
    if (!left && !joining.test(before)) continue;
    if (/^\d+$/u.test(spoken.value)) out = `${before}${spoken.value}${after}`;
    else unreadable = true;
  }
  return { text: out, unreadable };
}

/**
 * A sentence that gives the range of a property over a set (`between A and B`, `from A to B`) is verified like a ranking: it names one orderable property of the cited elements, every element of the ranked type that was sent is cited with a
 * shown value of it, A is the least value among them and B the greatest. A figure is the value as the line writes it; a date or a time of an instant is an exact part of the instant the line holds for the least or the greatest, never a rounding; a
 * date the sentence gives besides (`on 2022-09-09`) is the date of every one of them. A partly cited set, a mixed class, a wrong end and a masked or missing value are not verified.
 */
export function rangeHolds(sentence: Sentence, assembled: CheckedText): boolean {
  const plain = sentence.text.normalize('NFC');
  // the ends of a range are figures of one run of digits: a scale after an end (`5 thousand`) is read into the figure, an end in words beside an end in digits is read as the digits it states, and an end that is written in words
  // beside another, or in digits outside the first plane, is a range the check cannot read, so that it is not verified
  const mixed = mixedRangeEnds(foldScales(asciiDigitsInPlace(plain)));
  if (mixed.unreadable) return false;
  const text = mixed.text;
  const range = RANGE.exec(text);
  if (range === null) {
    const spoken = wordNumbersIn(plain);
    const opens = spoken.some((first, index) => {
      const second = spoken[index + 1];
      return second !== undefined && /(?:between|from)\s+["“]?$/iu.test(plain.slice(Math.max(0, first.index - 12), first.index)) && /^["”]?\s+(?:and|to)\s+["“]?$/iu.test(plain.slice(first.index + first.length, second.index));
    });
    return !opens && !(ASTRAL_DIGIT.test(plain) && /(?<![\p{L}\p{N}_-])(?:between|from)(?![\p{L}\p{N}_-])/iu.test(plain));
  }
  const [whole = '', first = '', second = ''] = range;
  const cited = citedElements(sentence, assembled);
  const carries = (key: string): readonly RankedProperty[] => assembled.rankedValues?.get(key) ?? [];
  if (assembled.rankedValues === undefined) return false;
  const typeOf = (key: string): string | undefined => assembled.elementTypes?.get(key);
  const outside = text.replace(whole, ' ');
  // every pair of a type and an orderable property that the cited elements hold is a candidate for what the range is over
  const pairs = [...new Map(cited.flatMap((key) => {
    const type = typeOf(key);
    return type === undefined ? [] : carries(key).filter((entry) => ORDERED_CLASSES.has(entry.dataClass)).map((entry) => [`${type}\u0000${entry.key}\u0000${entry.dataClass}`, { type, property: entry.key, dataClass: entry.dataClass }] as const);
  }))].map(([, pair]) => pair);
  const temporal = (literal: string): boolean => /^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/u.test(literal);
  // the ends are both dates or times, or both figures; a pair of another kind is no range over a set
  if (temporal(first) !== temporal(second)) return true;
  const ofTime = temporal(first);
  // an end that is a time of day or an instant is of a property that holds a time, not of one that holds a day alone
  const ofATime = !/^\d{4}-\d{2}-\d{2}$/u.test(first) || !/^\d{4}-\d{2}-\d{2}$/u.test(second);
  const fitting = pairs.filter((pair) => (ofTime ? TIME_CLASSES.has(pair.dataClass) && (!ofATime || pair.dataClass !== 'date') : pair.dataClass === 'number'));
  // a property of another class that the sentence happens to name is no property of this range
  const keyNamed = [...new Set(fitting.map((pair) => pair.property))].filter((key) => termIn(key, outside));
  if (keyNamed.length > 1) return false;
  const wordOf = new Map(typesSent(assembled).map(({ type, word }) => [type, word]));
  const flat = flatten(outside);
  const plural = (word: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_-])${word.endsWith('y') ? `${escapeRegex(word.slice(0, -1))}ies` : `${escapeRegex(word)}(?:s|es)`}(?![\\p{L}\\p{N}_-])`, 'iu').test(flat);
  // figures that name no property: a range over the figures of a set only when the sentence names a cited type by its plural noun, as for dates and times; a singular subject (`Ledger A-1 was active from 2019 to 2021`) is judged as before
  const needsPlural = keyNamed.length === 0 && !ofTime;
  const named = (type: string): boolean => {
    const word = wordOf.get(type);
    return word !== undefined && (needsPlural ? plural(flatten(word).trim()) : termIn(word, outside));
  };
  if (needsPlural && !fitting.some((pair) => named(pair.type))) return true;
  let candidates = fitting.filter((pair) => keyNamed.length === 0 || pair.property === keyNamed[0]);
  // a sentence that names a type with its noun is about that type alone: an element of another type cited beside it is context
  const namedTypes = new Set(candidates.filter((pair) => named(pair.type)).map((pair) => pair.type));
  // more than one type named: not verified, whichever of them would hold
  if (namedTypes.size > 1) return false;
  if (namedTypes.size > 0) candidates = candidates.filter((pair) => namedTypes.has(pair.type));
  if (candidates.length === 0) return keyNamed.length === 0;
  /** Whether the range holds over one property of one type: the whole set of its type is cited with values, A is the least, B the greatest, and a time of day or a date beside it is the one of every element. */
  const verifies = (rankedType: string, property: string): boolean => {
    const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
    const members = [...(assembled.elementTypes ?? [])].filter(([key, type]) => type === rankedType && !lines.has(key)).map(([key]) => key);
    const values = new Map<string, { readonly dataClass: string; readonly value: string }>();
    for (const key of members) {
      const entry = carries(key).find((candidate) => candidate.key === property);
      if (!cited.includes(key) || entry === undefined || entry.value === undefined || !ORDERED_CLASSES.has(entry.dataClass)) return false;
      values.set(key, { dataClass: entry.dataClass, value: entry.value });
    }
    const classes = new Set([...values.values()].map((held) => held.dataClass));
    const [dataClass] = classes;
    if (dataClass === undefined || classes.size !== 1) return false;
    const ordered = [...values].sort(([, left], [, right]) => compareValues(dataClass, left.value, right.value));
    const least = ordered[0];
    const greatest = ordered[ordered.length - 1];
    if (least === undefined || greatest === undefined) return false;
    const holders = (end: readonly [string, { readonly value: string }]): string[] => ordered.filter(([, held]) => compareValues(dataClass, held.value, end[1].value) === 0).map(([key]) => key);
    const endHolds = (literal: string, end: readonly [string, { readonly dataClass: string; readonly value: string }]): boolean => {
      if (dataClass === 'number') return decimalKey(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u.test(literal.replace(/^[-+]/u, '')) ? literal.replaceAll(',', '') : literal) === end[1].value;
      return holders(end).some((key) => {
        const instant = instantOfLine(assembled.lines.get(key) ?? '', dataClass, end[1].value);
        return instant !== undefined && (dataClass === 'date' ? literal === instant : partsOfInstant(instant).includes(literal));
      });
    };
    if (!endHolds(first, least) || !endHolds(second, greatest)) return false;
    // an end that is a time of day says that every instant of the set lies in that window of one day: the set shares one date
    if (dataClass !== 'number' && (!/^\d{4}-/u.test(first) || !/^\d{4}-/u.test(second))) {
      const dates = new Set(members.map((key) => instantOfLine(assembled.lines.get(key) ?? '', dataClass, values.get(key)?.value ?? '')?.slice(0, 10)));
      if (dates.size !== 1 || dates.has(undefined)) return false;
    }
    // a date the sentence gives besides the range is the date of every element of the set
    if (dataClass !== 'number') {
      for (const other of text.replace(whole, ' ').matchAll(TEMPORAL_LITERAL_IN_TEXT)) {
        if (!/^\d{4}-\d{2}-\d{2}$/u.test(other[0])) continue;
        if (!members.every((key) => instantOfLine(assembled.lines.get(key) ?? '', dataClass, values.get(key)?.value ?? '')?.startsWith(other[0]) === true)) return false;
      }
    }
    return true;
  };
  // no type is named and more than one could be what the range is over: it holds only when every one of them with its whole set cited has a property that verifies it; a type cited in part is context
  const candidateTypes = new Set(candidates.map((pair) => pair.type));
  if (candidateTypes.size > 1) {
    const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
    const wholeSet = (type: string): boolean => [...(assembled.elementTypes ?? [])].every(([key, held]) => held !== type || lines.has(key) || cited.includes(key));
    const fullyCited = [...candidateTypes].filter(wholeSet);
    return fullyCited.length > 0 && fullyCited.every((type) => candidates.some((pair) => pair.type === type && verifies(pair.type, pair.property)));
  }
  return candidates.some((pair) => verifies(pair.type, pair.property));
}
