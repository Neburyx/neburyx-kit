import { ESCAPED, elementTypeName, namesOfElements, namesOfKey, namesType } from './counts.ts';
import { occursWhole, words } from './lines.ts';
import { CARDINAL_WORDS, QUOTED } from './patterns.ts';
import { ORDERED_CLASSES, TIME_CLASSES, compareValues, decimalKey, temporalKey } from './ordered.ts';
import { type CheckedText, type RankedProperty, type Sentence } from './types.ts';
import { numbersIn } from './numbers.ts';
import { ASTRAL_DIGIT, SPOKEN_BARE_GROUP, SPOKEN_FIGURE_IS, SPOKEN_FIGURE_VERB, SPOKEN_GROUP, SPOKEN_OTHER_ONE, SPOKEN_PARTITIVE, SPOKEN_SHARE_OF, asciiDigitsInPlace, foldScales, wordNumbersIn } from './number-forms.ts';
import { NEGATION, citedElements, clauseAt } from './absence.ts';
import { enumeratedScope, scopeOf } from './scope.ts';

export const WB = '(?<![\\p{L}\\p{N}_-])';

export const WE = '(?![\\p{L}\\p{N}_-])';

const ASCII_ONLY = /^[\u0000-\u007f]*$/u;

/**
 * Whether a name can be in a text, read before a pattern is built for it: a text of thousands of elements has thousands of names, and a pattern built and run for each costs seconds on the first sentence. A name that is not in the text is not blanked. An ignore-case match is read by lower case for a name of ASCII letters only: the only other letters that match one are `ſ` (as `s`) and the Kelvin sign (as `k`, which lower case already gives), and a name of other letters is left to its pattern.
 */
export function mayHold(text: string, name: string, ignoreCase: boolean): boolean {
  if (!ignoreCase) return text.includes(name);
  return !ASCII_ONLY.test(name) || text.toLowerCase().replaceAll('ſ', 's').includes(name.toLowerCase());
}

/** The text with each name, where it is written as a whole, as spaces of its length. */
export function blankNames(text: string, names: readonly string[], ignoreCase: boolean): string {
  let out = text;
  for (const name of names) if (mayHold(out, name, ignoreCase)) out = out.replace(new RegExp(`${WB}${ESCAPED(name)}${WE}`, ignoreCase ? 'giu' : 'gu'), (found) => ' '.repeat(found.length));
  return out;
}

/** The end of a ranking word: a hyphen and more letters (`highest-value`) are still the word. */
const RWE = '(?![\\p{L}\\p{N}_])';

/** The words of a ranking, with their direction: language, never a word of a domain. `most` counts only after the words that make it a measure (`the most`, `has most`), never as a quantifier; `at least` and `at most` are neither. */
const RANKING_WORDS: readonly (readonly [RegExp, 'max' | 'min'])[] = [
  [new RegExp(`${WB}(?:largest|biggest|greatest|highest|maximum|latest)${RWE}`, 'giu'), 'max'],
  [new RegExp(`${WB}(?:smallest|lowest|minimum|earliest|fewest)${RWE}`, 'giu'), 'min'],
  [new RegExp(`${WB}(?<!at\\s+)least${RWE}`, 'giu'), 'min'],
  [new RegExp(`${WB}(?:the|has|have|had|holds?|with)\\s+(most)${RWE}(?!\\s+of${RWE})`, 'giu'), 'max'],
];

const MORE_THAN_READ = /(?<![\p{L}\p{N}_-])(?:in total|overall|anywhere|source-wide|not yet retrieved|(?:in|across|of|from) (?:the )?(?:entire |whole |full |complete )?(?:source|database|dataset|data|graph)|(?:entire|whole|full|complete) (?:source|database|dataset|data|graph))(?![\p{L}\p{N}_-])/iu;

const UNAVAILABLE = /(?<![\p{L}\p{N}_-])(?:do not show|does not show|is not shown|are not shown|cannot say|do not hold)(?![\p{L}\p{N}_-])/iu;

/** The words of a key or of a sentence: at capital letters, digits and anything that is no letter. */
export const subwordsOf = (text: string): string[] => (text.match(/\p{Lu}?\p{Ll}+|\p{Lu}+(?!\p{Ll})|\p{N}+/gu) ?? []).map((word) => word.toLowerCase());

/** `top` and `tops` as words of a ranking, the greatest: `top-ranked` and `top-rated` are one word. */
const TOP = new RegExp(`${WB}(?:top-ranked|top-rated|tops?)${RWE}`, 'giu');

/** The places of a screen that `top` may speak of: words of the product and of the language. */
const SCREEN_PLACE = '(?:view|screen|page|list|panel|table|row|bar|corner|edge|graph|timeline|card)s?';

/** `top` that names a position on the screen, a level or a topping up, and ranks nothing. */
const ORDINARY_TOP = new RegExp(`^top(?:[\\s-](?:level|left|right|up|down)${WE}|\\s+(?:(?:left|right)[\\s-])?${SCREEN_PLACE}${WE})|^tops[\\s-]up${WE}`, 'iu');

const ON = new RegExp(`${WB}on\\s+$`, 'iu');

const AT_THE_TOP = new RegExp(`${WB}(?:at|from)\\s+the\\s+$`, 'iu');

const OF_A_PLACE = new RegExp(`^top[\\s-](?:(?:left|right)\\s+)?(?:of\\s+(?:the\\s+|this\\s+)?${SCREEN_PLACE}${WE}|(?:left|right)${WE})`, 'iu');

/** Whether the `top` at a position is one of the ordinary uses of the word. At the top of a place is one only where nothing in its clause says by what. */
function ordinaryTop(text: string, at: number): boolean {
  // the words just before and after are all that decide: a long text is not read again for each use
  const before = text.slice(Math.max(0, at - 40), at);
  const from = text.slice(at, at + 200);
  // `on top of` is a position or an addition; `on top` with nothing after it of that kind ranks
  if (ON.test(before) && /^top\s+of(?![\p{L}\p{N}_])/iu.test(from)) return true;
  if (/^top\s+to\s+bottom/iu.test(from)) return true;
  const place = AT_THE_TOP.test(before) ? OF_A_PLACE.exec(from) : null;
  if (place !== null) {
    // by what is said in the words that follow the place, in its clause: `by`, `for` or `in` something, or a figure right after it
    const rest = /^(?:[^.,;:!?]|[.,](?=\d))*?(?=$|[.,;:!?](?!\d)|(?<![\p{L}\p{N}_-])(?:and|but|while|where)(?![\p{L}\p{N}_-]))/u.exec(from.slice(place[0].length))?.[0] ?? '';
    return !/(?<![\p{L}\p{N}_-])(?:by|for|in)(?![\p{L}\p{N}_-])|^\s*(?:(?:with|at)\s+)?[-+]?\d/iu.test(rest);
  }
  return ORDINARY_TOP.test(from);
}

/** The uses of `top` that rank, outside quoted text: a title in quotes is a name. */
function rankingTopsIn(text: string): { readonly direction: 'max'; readonly index: number; readonly end: number; readonly word: string }[] {
  const unquoted = text.replace(QUOTED, (quoted) => ' '.repeat(quoted.length));
  return [...unquoted.matchAll(TOP)].filter((found) => !ordinaryTop(unquoted, found.index)).map((found) => ({ direction: 'max' as const, index: found.index, end: found.index + found[0].length, word: 'top' }));
}

/** A ranking written with `top` that names more than one element, or says an element is only near the top: nothing the cited values can show. */
const NOT_ONE_AT_THE_TOP = (text: string, statement: { readonly index: number; readonly end: number }): boolean =>
  new RegExp(`^\\s+(?:\\d+|${CARDINAL_WORDS}|few|several)(?![\\p{L}\\p{N}_])`, 'iu').test(text.slice(statement.end)) || /(?<![\p{L}\p{N}_-])(?:one\s+of|among|in)\s+(?:the\s+)?$/iu.test(text.slice(0, statement.index));

/** The ranking words of a text, with where each one ends. */
export const rankingWordsIn = (text: string): { readonly direction: 'max' | 'min'; readonly index: number; readonly end: number; readonly word: string }[] =>
  [...RANKING_WORDS.flatMap(([pattern, direction]) => [...text.matchAll(pattern)].map((found) => ({ direction, index: found.index, end: found.index + found[0].length, word: (found[1] ?? found[0]).toLowerCase() }))), ...rankingTopsIn(text)].sort((first, second) => first.index - second.index);

/** The words that follow a position, each with where it ends: letters and digits, joined only by white space, hyphens and underscores, so that a mark of punctuation ends them. */
function wordsAfter(text: string, from: number): { readonly raw: string; readonly end: number }[] {
  const out: { raw: string; end: number }[] = [];
  let at = from;
  for (;;) {
    const found = /^[\s_-]*([\p{L}\p{N}]+)/u.exec(text.slice(at));
    if (found === null || (out.length === 0 && !/^\s/u.test(text.slice(at)))) break;
    at += found[0].length;
    out.push({ raw: found[1] ?? '', end: at });
  }
  return out;
}

/** The property a ranking word names: the key whose words follow it whole and in order, an exact raw key before any other match, and a prefix of a key's words only when no other key starts with them. Undefined when none or more than one. */
export function propertyAfter(text: string, from: number, keys: readonly string[]): { readonly key: string; readonly end: number } | undefined {
  const following = wordsAfter(text, from);
  const first = following[0];
  if (first === undefined) return undefined;
  const exact = keys.find((key) => key === first.raw);
  if (exact !== undefined) return { key: exact, end: first.end };
  const pieces = following.flatMap((word, index) => subwordsOf(word.raw).map((sub) => ({ sub, token: index })));
  const matched = keys.map((key) => {
    const own = subwordsOf(key);
    let length = 0;
    while (length < own.length && length < pieces.length && own[length] === pieces[length]?.sub) length += 1;
    return { key, length, whole: length === own.length && own.length > 0 };
  }).filter((entry) => entry.length > 0);
  const wholes = matched.filter((entry) => entry.whole);
  const best = wholes.length > 0 ? wholes : matched;
  const longest = Math.max(...best.map((entry) => entry.length), 0);
  const chosen = best.filter((entry) => entry.length === longest);
  const only = chosen[0];
  if (only === undefined || chosen.length !== 1) return undefined;
  const lastToken = pieces[only.length - 1]?.token ?? 0;
  return { key: only.key, end: following[lastToken]?.end ?? first.end };
}

/** The property a sentence names before its ranking word (`has amountValue 12, the largest of them`): the one key of the cited elements that is written there whole, nothing when none or several are. */
export function propertyBefore(text: string, until: number, keys: readonly string[]): { readonly key: string; readonly end: number } | undefined {
  const before = text.slice(0, until);
  const written = keys.flatMap((key) => {
    const pieces = subwordsOf(key);
    if (pieces.length === 0) return [];
    const ends = [...before.matchAll(new RegExp(`${WB}${pieces.map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]*')}${WE}`, 'giu'))].map((found) => found.index + found[0].length);
    const end = ends[ends.length - 1];
    return end === undefined ? [] : [{ key, end }];
  });
  const [only] = written;
  return written.length === 1 ? only : undefined;
}

const NUMBER_LITERAL = /[-+]?(?:\d(?:[\d,]*\d)?(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/u;

const TEMPORAL_LITERAL: Readonly<Record<string, RegExp>> = {
  dateTime: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})(?:\[[^\]]*\])?/u,
  localDateTime: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?![\d.:]|Z|[+-]\d)/u,
  date: /\d{4}-\d{2}-\d{2}(?![\dT])/u,
};

/** The figure a sentence writes for the ranked property: the first literal of the class that follows the words of the property in the same clause, read whole. `invalid` for a literal that is no valid value of the class, or a time written in another shape than the class's. */
export function writtenValueOf(text: string, from: number, dataClass: string): { readonly value?: string; readonly invalid?: true } {
  const clause = text.slice(from).split(/[.;!?](?:\s|$)/u)[0] ?? '';
  const pattern = dataClass === 'number' ? NUMBER_LITERAL : TEMPORAL_LITERAL[dataClass];
  const found = pattern === undefined ? null : pattern.exec(clause);
  if (dataClass !== 'number') {
    const any = /\d{4}-\d{2}-\d{2}[T\d:.Z+-]*(?:\[[^\]]*\])?/u.exec(clause);
    if (any !== null && (found === null || found.index !== any.index || found[0] !== any[0])) return { invalid: true };
  }
  if (found === null) return {};
  const literal = found[0];
  const value = dataClass === 'number' ? decimalKey(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u.test(literal.replace(/^[-+]/u, '')) ? literal.replaceAll(',', '') : literal) : temporalKey(dataClass, literal);
  return value === undefined ? { invalid: true } : { value };
}

const NOT_ABLE = '(?:cannot|can\\s+not|can[\'\u2019]t|could\\s+not|couldn[\'\u2019]t)';

const LINKING_WORD = '(?:and|but|so|which|while|or|yet|because)(?![\\p{L}])';

/** `<ranking word> … cannot be named`: words alone between them, none that opens another assertion, and no `to be …` after, which would say something of what is ranked. */
const REFUSED_AFTER = new RegExp(`^(?:\\s+(?!${LINKING_WORD}|${NOT_ABLE})[\\p{L}\'\u2019_-]+){0,5}?\\s+${NOT_ABLE}\\s+be\\s+(?:named|identified|determined|told|ranked|said|established|stated|chosen|picked(?:\\s+out)?)${WE}(?!\\s+to${WE})`, 'iu');

/** `cannot identify the <ranking word>`. */
const REFUSED_BEFORE = new RegExp(`${WB}${NOT_ABLE}\\s+(?:name|identify|determine|tell|rank|establish|state|choose|pick\\s+out)\\s+(?:(?:which\\s+is\\s+)?(?:the|a)\\s+)?$`, 'iu');

/** Words after a refusal that go on to say who holds the ranking after all. */
const GOES_ON_TO_HOLD = /(?<![\p{L}\p{N}_-])(?:which\s+is|it\s+is|except|other\s+than|apart\s+from|besides)(?![\p{L}\p{N}_-])/iu;

/**
 * Whether a sentence says that the ranking a word stands for cannot be made, and goes on to name no holder: it ranks nothing. In the rest of the sentence, for either form of the refusal, a holder is the name of an element
 * that has a value that could be ranked, a figure that is such a value of a cited element or is not written on a cited line of a read, or words that lead to a holder (`it is`, `except`, `other than`).
 */
function refusesToRank(sentence: Sentence, assembled: CheckedText, text: string, statement: { readonly index: number; readonly end: number }): boolean {
  const written = sentence.text.normalize('NFC');
  const rankable = [...(assembled.rankedValues ?? [])].filter(([, properties]) => properties.some((property) => ORDERED_CLASSES.has(property.dataClass)));
  const names = rankable.flatMap(([key]) => namesOfKey(key, assembled)).filter((name) => name !== '');
  const holdsNothing = (from: number): boolean => {
    const stop = /[.!?](?!\d)/u.exec(text.slice(from));
    const until = stop === null ? text.length : from + stop.index;
    const rest = written.slice(from, until);
    if (GOES_ON_TO_HOLD.test(text.slice(from, until)) || names.some((name) => occursWhole(name, rest))) return false;
    const read = new Set(sentence.cites.filter((cite) => assembled.readKeys?.has(cite) === true).flatMap((cite) => numbersIn(assembled.lines.get(cite) ?? '', false, 'both')));
    const values = new Set(sentence.cites.flatMap((cite) => (assembled.rankedValues?.get(cite) ?? []).flatMap((property) => (property.value === undefined ? [] : [property.value]))));
    return numbersIn(text.slice(from, until)).every((figure) => read.has(figure) && !values.has(figure));
  };
  if (REFUSED_BEFORE.test(text.slice(Math.max(0, statement.index - 60), statement.index))) return holdsNothing(statement.end);
  const found = REFUSED_AFTER.exec(text.slice(statement.end, statement.end + 200));
  if (found === null) return false;
  const after = statement.end + found[0].length;
  // a name between the ranking word and the refusal (blanked in the text read) is a holder the sentence speaks of
  return written.slice(statement.end, after) === text.slice(statement.end, after) && holdsNothing(after);
}

/**
 * The first number written in words in a text that states a figure: not a share of a group (`nine of the two`), not the group itself (`of the two`, `among the three`), not the size of a counted set (`the two widgets`, a type of
 * an element follows it) and not the pronoun `one` (`the other one`).
 */
function spokenFiguresIn(text: string, assembled: CheckedText, standingApart = false): { readonly index: number; readonly length: number; readonly value: string }[] {
  const types = [...new Set([...(assembled.elementTypes?.values() ?? [])].map(elementTypeName)), 'entity', 'relationship', 'element'];
  return wordNumbersIn(text).filter((spoken) => {
    const after = text.slice(spoken.index + spoken.length);
    if (SPOKEN_PARTITIVE.test(after)) return false;
    if (/^\s+\S/u.test(after) && types.some((name) => namesType(after.trimStart(), name))) return false;
    const before = text.slice(0, spoken.index);
    // a figure that stands apart before the ranking is one stated for it only: `of two`, `among two` name a group, and `one` is a pronoun or an idiom (`for one`, `the one`) unless a verb or `at`/`with` governs it
    if (standingApart && (SPOKEN_BARE_GROUP.test(before) || (spoken.value === '1' && !SPOKEN_FIGURE_VERB.test(before)))) return false;
    return !SPOKEN_GROUP.test(before) && !SPOKEN_SHARE_OF.test(before) && !(spoken.value === '1' && SPOKEN_OTHER_ONE.test(before));
  });
}
const spokenFigureIn = (text: string, assembled: CheckedText): { readonly index: number; readonly length: number; readonly value: string } | undefined => spokenFiguresIn(text, assembled)[0];

/**
 * A sentence that ranks (says the largest, smallest, latest, earliest, fewest, most or least) is verified against the values it rests on, or removed. It must name one property of the cited elements whose words follow the ranking word, in a data class
 * that can be ordered (a number, a date or an instant, compared exactly), and every element of the ranked type that was sent must be cited with a shown value of it: the element it names, or the figure it writes, must be the one extreme value, held by
 * exactly one element. A negated or conflicting ranking, a ranking of something that is no property (a count of related elements, a sum), a ranking over more than was read, a masked or missing value, an uncited element and a tie are not verified.
 * An honest statement that the elements do not show an answer is judged as before. The names of the elements and the keys of the properties are the mapping's: nothing here is a word of a domain.
 */
export function rankingHolds(sentence: Sentence, assembled: CheckedText): boolean {
  const names = namesOfElements(assembled);
  // what names an element is no ranking word and no property: the names are taken out, and what is quoted otherwise stays, since an asserted value may be quoted
  const blanked = blankNames(sentence.text.normalize('NFC'), names, true);
  const text = asciiDigitsInPlace(blanked);
  const all = rankingWordsIn(text);
  if (all.length === 0) return true;
  // one ranking is verified at most: a sentence with dozens of ranking words is not read word by word against its rest
  if (all.length > 40) return false;
  const cited = citedElements(sentence, assembled);
  const carries = (key: string): readonly RankedProperty[] => assembled.rankedValues?.get(key) ?? [];
  const shownKeys = [...new Set(cited.flatMap((key) => carries(key).filter((entry) => entry.value !== undefined).map((entry) => entry.key)))];
  // a clause that says the elements do not show an answer, and ranks no property that the cited elements show a value of, is an honest statement judged as before
  const exempt = (statement: { readonly index: number; readonly end: number }): boolean => UNAVAILABLE.test(clauseAt(text, statement.index)) && propertyAfter(text, statement.end, shownKeys) === undefined;
  // a ranking word that begins a property key the cited elements carry, and is followed by the rest of its words, names the property and ranks nothing (`latest status`); `a maximum of` is a quantity, not an assertion
  const everyKey = [...new Set(cited.flatMap((key) => carries(key).map((entry) => entry.key)))];
  const namesProperty = (statement: { readonly end: number; readonly word: string; readonly index: number }): boolean => {
    const following = wordsAfter(text, statement.end).flatMap((word) => subwordsOf(word.raw));
    const words = [statement.word, ...following];
    const asKey = everyKey.some((key) => {
      const own = subwordsOf(key);
      return own.length >= 2 && own[0] === statement.word && own.every((part, position) => words[position] === part);
    });
    return asKey || /(?:^|\s)an?\s+$/iu.test(text.slice(0, statement.index));
  };
  const statements = all.filter((statement) => !namesProperty(statement) && !exempt(statement) && !refusesToRank(sentence, assembled, text, statement));
  if (statements.length === 0) return true;
  // one ranking statement in a sentence: a compound ranking is written as separate sentences
  const [statement] = statements;
  if (statement === undefined || statements.length > 1 || assembled.rankedValues === undefined) return false;
  const clauseStart = Math.max(text.lastIndexOf(',', statement.index), text.lastIndexOf(';', statement.index), text.lastIndexOf('.', statement.index), text.lastIndexOf(' but ', statement.index), -1) + 1;
  if (NEGATION.test(text.slice(clauseStart, statement.index))) return false;
  if (statement.word === 'top' && NOT_ONE_AT_THE_TOP(text, statement)) return false;
  if (MORE_THAN_READ.test(text)) return false;
  const carriers = cited.filter((key) => carries(key).length > 0);
  const keys = [...new Set(carriers.flatMap((key) => carries(key).map((property) => property.key)))];
  // `on top with <property>`, `ranks top by <property>`: for `top` the property may follow the word that says by what
  const link = statement.word === 'top' ? (/^\s+(?:with|by|for)(?:\s+(?:an?|the))?(?=\s)/iu.exec(text.slice(statement.end))?.[0].length ?? 0) : 0;
  const property = propertyAfter(text, statement.end + link, keys) ?? propertyBefore(text, statement.index, keys);
  if (property === undefined) return false;
  const typeOf = (key: string): string | undefined => assembled.elementTypes?.get(key);
  const holders = carriers.filter((key) => carries(key).some((entry) => entry.key === property.key));
  const listed = enumeratedScope(sentence, assembled);
  const sentence_ = listed?.outside ?? sentence.text.normalize('NFC');
  const named = (key: string): boolean => namesOfKey(key, assembled).some((name) => name !== '' && occursWhole(name, sentence_));
  let types = [...new Set(holders.map((key) => typeOf(key)).filter((type): type is string => type !== undefined))];
  if (listed !== undefined && listed.keys.every((key) => holders.includes(key))) types = [listed.type];
  else if (types.length > 1) types = [...new Set(holders.filter(named).map((key) => typeOf(key)).filter((type): type is string => type !== undefined))];
  const [rankedType] = types;
  if (rankedType === undefined || types.length !== 1) return false;
  const candidates = holders.filter((key) => typeOf(key) === rankedType && named(key));
  if (candidates.length > 1) return false;
  const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
  const scope = scopeOf(sentence, assembled, rankedType);
  const population = scope?.keys ?? [...(assembled.elementTypes ?? [])].filter(([key, type]) => type === rankedType && !lines.has(key)).map(([key]) => key);
  const values = new Map<string, { readonly dataClass: string; readonly value: string }>();
  for (const key of population) {
    const entry = carries(key).find((candidate) => candidate.key === property.key);
    if (!cited.includes(key) || entry === undefined || entry.value === undefined || !ORDERED_CLASSES.has(entry.dataClass)) return false;
    values.set(key, { dataClass: entry.dataClass, value: entry.value });
  }
  const classes = new Set([...values.values()].map((held) => held.dataClass));
  const [dataClass] = classes;
  if (dataClass === undefined || classes.size !== 1) return false;
  if ((statement.word === 'latest' || statement.word === 'earliest') && !TIME_CLASSES.has(dataClass)) return false;
  const sign = statement.direction === 'max' ? 1 : -1;
  const ordered = [...values].sort(([, first], [, second]) => sign * compareValues(dataClass, second.value, first.value));
  const [top, next] = ordered;
  if (top === undefined || (next !== undefined && compareValues(dataClass, top[1].value, next[1].value) === 0)) return false;
  // a scale after digits (`5 thousand`) is read into the figure, as for a range
  const asserted = writtenValueOf(foldScales(text.slice(property.end)), 0, dataClass);
  if (asserted.invalid === true) return false;
  const clause = text.slice(property.end).split(/[.;!?](?:\s|$)/u)[0] ?? '';
  // a digit outside the first plane is not read in place: such a figure is not verified
  if (ASTRAL_DIGIT.test(blanked.slice(property.end).split(/[.;!?](?:\s|$)/u)[0] ?? '')) return false;
  // a figure written in words that the check cannot read is no assertion that went unmade: the first number of the clause, straight after the property (`, three`, `of nine`), and one that stands apart before the ranking (`has nine,
  // the largest`, `With nine, ...`), make a ranking that is not verified; a share of a group (`nine of the two`), the group (`of the two`), the size of a counted set (`the two widgets`) and the pronoun `one` state no figure
  if (asserted.value === undefined && spokenFigureIn(clause, assembled) !== undefined) return false;
  const beforeText = text.slice(0, statement.index);
  // a figure of the words before the ranking, ended by a mark or a dash, a bracket or `is`, or the last words before it (`has nine — the largest`, `Nine is the largest`, `has nine, the largest`)
  if (spokenFiguresIn(beforeText, assembled, true).some((apart) => /^\s*(?:[,;:()\u2014\u2013]|-\s|$)/iu.test(beforeText.slice(apart.index + apart.length)) || SPOKEN_FIGURE_IS.test(beforeText.slice(apart.index + apart.length)))) return false;
  const [only] = candidates;
  if (only === undefined && asserted.value === undefined) return false;
  if (only !== undefined && only !== top[0]) return false;
  return asserted.value === undefined || compareValues(dataClass, asserted.value, top[1].value) === 0;
}
