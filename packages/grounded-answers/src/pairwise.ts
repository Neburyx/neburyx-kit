import { NEGATION } from './absence.ts';
import { ESCAPED, namesOfElements, namesOfKey } from './counts.ts';
import { ORDERED_CLASSES, TIME_CLASSES, compareValues } from './ordered.ts';
import { WB, WE, blankNames, propertyAfter, propertyBefore, subwordsOf, writtenValueOf } from './ranking.ts';
import { type CheckedText, type RankedProperty, type Sentence } from './types.ts';

/**
 * The words of a comparison of two values, with the order each says: words of the language, never of a domain. An adjective (`higher`) and a word of quantity (`more`) compare with what follows `than`, `compared with` or
 * `relative to`; a verb (`exceeds`, `beats`, `trails`) and a preposition (`above`, `ahead of`, `below`, `behind`) compare with what follows them; a preposition with no property named states a position
 * (`listed above B`) and compares nothing. A word of quantity, a verb or a preposition with no element or figure after it compares nothing.
 */
const COMPARISON_WORD = new RegExp(
  `${WB}(?:(larger|bigger|greater|higher|later|newer|more\\s+recent)|(smaller|lower|earlier|older|less\\s+recent)|(more|fewer|less)|(exceeds|exceeded|exceed|surpasses|surpassed|surpass|outranks|outranked|outrank|beats|beat|outscores|outscored|outscore)|(trails|trailed|trail)|(above|ahead\\s+of)|(below|behind))${WE}`,
  'giu',
);

const THAN = new RegExp(`${WB}(?:than|compared\\s+(?:with|to)|relative\\s+to)${WE}`, 'iu');

/** Where the clause of a comparison ends: a mark that ends a sentence or a clause, not inside a number, or a word that turns the sentence. */
const CLAUSE_END = new RegExp(`[.;!?](?!\\d)|${WB}(?:but|while|whereas|although)${WE}`, 'iu');

/** What may stand between two names of one list: a possessive, commas, brackets, `and`, `or`, `nor`, `both`, `also`, a repeated `than` and `the <property> of`. */
const JOINS = /^(?:['\u2019]s?)?[\s,;&()]*(?:(?:(?:and|or|nor|as\s+well\s+as)(?:\s+(?:also|than|to|then))?|both|also|than)[\s,]+)?(?:(?:that|those|the\s+[\p{L}\p{N}_ -]{1,40}?)\s+of\s+)?$/iu;

/** Words after `than` that compare with a set of elements no value of which the sentence names: a ranking in disguise. */
const OVER_A_SET = new RegExp(`^\\s*(?:(?:the|any|all|every|each|most|other)\\s+)*(?:others?|rest|remaining|all|most|any|every|each|ones?)${WE}`, 'iu');

/** Where the sentence that holds a position starts: after the last mark that ends a sentence, followed by a space (so that `0.31` stays whole). */
const sentenceStartOf = (text: string, at: number): number => {
  let start = 0;
  for (const mark of text.slice(0, at).matchAll(/[.;!?](?=\s)/gu)) start = mark.index + 1;
  return start;
};

/** Where the clause of a subject starts: after the last comma, mark or turning word before it, so that a negation in an earlier clause (`although no loop was found, A is higher than B`) is not read as the comparison's. */
const clauseStartOf = (text: string, at: number): number => {
  let start = sentenceStartOf(text, at);
  for (const mark of text.slice(0, at).matchAll(new RegExp(`[,:](?=\\s)|${WB}(?:but|while|whereas|although|though)${WE}`, 'giu'))) start = Math.max(start, mark.index + mark[0].length);
  return start;
};

/** The words that turn an earlier object into the subject of a comparison (`B, which is higher than C`). */
const RELATIVE = new RegExp(`^\\s*,?\\s*(?:which|that|who)${WE}`, 'iu');

const TIME_WORD = /^(?:later|newer|earlier|older|more\s+recent|less\s+recent)$/iu;

/** The most comparisons of one sentence that are read: a sentence with more is removed, since each is checked against the values one by one. */
const MOST_COMPARISONS = 20;

interface Mention {
  readonly key: string;
  readonly index: number;
  readonly end: number;
}

/** Where the elements of the text are named in a sentence, by their titles and ids, written whole; undefined when a name written there belongs to two elements. */
function mentionsIn(text: string, assembled: CheckedText): Mention[] | undefined {
  const types = assembled.elementTypes;
  if (types === undefined) return [];
  const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
  const owners = new Map<string, Set<string>>();
  for (const [key] of types) {
    if (lines.has(key)) continue;
    for (const name of namesOfKey(key, assembled)) if (name !== '') owners.set(name.toLowerCase(), (owners.get(name.toLowerCase()) ?? new Set()).add(key));
  }
  const out: Mention[] = [];
  let shared = false;
  // the longest names first, so that a name inside a longer title is not read apart from it
  const taken = new Array<boolean>(text.length).fill(false);
  for (const name of [...owners.keys()].sort((first, second) => second.length - first.length)) {
    if (!text.toLowerCase().includes(name)) continue;
    const keys = owners.get(name) ?? new Set();
    for (const found of text.matchAll(new RegExp(`${WB}${ESCAPED(name)}${WE}`, 'giu'))) {
      const end = found.index + found[0].length;
      if (taken.slice(found.index, end).some(Boolean)) continue;
      taken.fill(true, found.index, end);
      const [key] = keys;
      if (keys.size !== 1 || key === undefined) shared = true;
      else out.push({ key, index: found.index, end });
    }
  }
  return shared ? undefined : out.sort((first, second) => first.index - second.index);
}

/** The run of names joined as one list that starts at the first mention in a stretch of the text. */
function listFrom(text: string, mentions: readonly Mention[], from: number, to: number): Mention[] {
  const inside = mentions.filter((mention) => mention.index >= from && mention.end <= to);
  const [first] = inside;
  if (first === undefined) return [];
  const run = [first];
  for (const next of inside.slice(1)) {
    const last = run[run.length - 1] ?? first;
    if (!JOINS.test(text.slice(last.end, next.index))) break;
    run.push(next);
  }
  return run;
}

/**
 * A mention set off before the comparison word between two commas, in brackets or between two dashes with a word of its own (`A, unlike B, has …`, `A (unlike B) has …`, `A — unlike B — has …`): an aside, never the subject. A name
 * set off alone, or with other names and the words that join a list (`A, B, and C have …`, `the chosen one (A) has …`), is an item of a list or the name of what it follows, not an aside.
 */
const asideAt = (text: string, mentions: readonly Mention[], mention: Mention, until: number): boolean => {
  const between = (open: number, close: number): boolean => {
    if (open < 0 || close < 0 || close >= until || /[.;!?](?=\s)/u.test(text.slice(open, mention.index))) return false;
    let inside = text.slice(open + 1, close);
    for (const other of mentions) if (other.index > open && other.end <= close) inside = `${inside.slice(0, other.index - open - 1)}${' '.repeat(other.end - other.index)}${inside.slice(other.end - open - 1)}`;
    return /\p{L}/u.test(inside.replace(new RegExp(`${WB}(?:as\\s+well\\s+as|and|or|nor|both)${WE}`, 'giu'), ' '));
  };
  const bracket = text.lastIndexOf('(', mention.index);
  if (between(bracket, text.indexOf(')', mention.end)) && !text.slice(bracket, mention.index).includes(')')) return true;
  const dashes = [...text.matchAll(/[\u2014\u2013]|\s-\s/gu)].map((dash) => dash.index);
  const dashBefore = dashes.filter((index) => index < mention.index).pop() ?? -1;
  if (between(dashBefore, dashes.find((index) => index >= mention.end) ?? -1)) return true;
  return between(text.lastIndexOf(',', mention.index), text.indexOf(',', mention.end));
};

/** The subject of a comparison: the object of the comparison before it when a relative word follows that object (`B, which is higher than C`), or else the list of names that ends nearest before the word, leaving out an aside and the object of an earlier comparison of the sentence. */
function subjectsBefore(text: string, mentions: readonly Mention[], at: number, objects: ReadonlySet<Mention>, lastObjects: readonly Mention[]): Mention[] {
  const sentenceStart = sentenceStartOf(text, at);
  const lastObject = lastObjects[lastObjects.length - 1];
  if (lastObject !== undefined && lastObject.end <= at && RELATIVE.test(text.slice(lastObject.end, at)) && !mentions.some((mention) => mention.index >= lastObject.end && mention.end <= at)) return [...lastObjects];
  const candidates = mentions.filter((mention) => mention.end <= at && mention.index >= sentenceStart && !objects.has(mention) && !asideAt(text, mentions, mention, at));
  const last = candidates[candidates.length - 1];
  if (last === undefined) return [];
  const run = [last];
  for (const previous of [...candidates.slice(0, -1)].reverse()) {
    const head = run[0] ?? last;
    if (!JOINS.test(text.slice(previous.end, head.index))) break;
    run.unshift(previous);
  }
  return run;
}

const orderedValue = (properties: readonly RankedProperty[], key: string): { readonly dataClass: string; readonly value: string } | undefined => {
  const entry = properties.find((property) => property.key === key);
  return entry?.value === undefined || !ORDERED_CLASSES.has(entry.dataClass) ? undefined : { dataClass: entry.dataClass, value: entry.value };
};

/** The ordered properties with a shown value that every one of the elements carries, of a time class only for a word of time. */
const sharedOrdered = (carriers: readonly (readonly RankedProperty[])[], timeOnly: boolean): string[] => {
  const [first = [], ...rest] = carriers;
  return first
    .filter((property) => property.value !== undefined && ORDERED_CLASSES.has(property.dataClass) && (!timeOnly || TIME_CLASSES.has(property.dataClass)) && rest.every((other) => orderedValue(other, property.key) !== undefined))
    .map((property) => property.key);
};

/** The one key whose words stand whole in a stretch of the text, nothing when none or several do. */
function propertyWithin(text: string, keys: readonly string[]): string | undefined {
  const written = keys.filter((key) => {
    const pieces = subwordsOf(key);
    return pieces.length > 0 && new RegExp(`${WB}${pieces.map(ESCAPED).join('[\\s_-]*')}(?:s|es)?${WE}`, 'iu').test(text);
  });
  return written.length === 1 ? written[0] : undefined;
}

/**
 * A sentence that compares two values (`A has a higher score than B`, `A's date is earlier than B's`, `A exceeds B in score`, `A has a score above that of B`, `A has a higher score than 0.5`) is kept only when every value it
 * compares is shown and the order it states holds, strictly. The subject is the list of elements named last before the comparison word (an aside between commas and the object of an earlier comparison left out); the object is the
 * list of elements named first after `than` (or after the verb or preposition), or a figure written there. Each pair is compared on the property the sentence names, or, when it names none, on the one ordered property all of them
 * show (of a time class for a word of time). Every element must be cited, every value present, unmasked, valid in its class and of one class. A missing or masked value, a property with no values sent, something that is no property
 * (a count of related elements, whose bound or unknown label the line gives), a negated comparison, a comparison with a set no value of which is named (`higher than the others`), an uncited element and a tie are not verified. A
 * comparison word with no element before it, or with neither an element, a figure, a set nor a named property after it (`later than expected`), compares no shown values and is left to the other checks. Runs only when the host opts in.
 */
export function pairwiseHolds(sentence: Sentence, assembled: CheckedText): boolean {
  if (assembled.comparisons !== true) return true;
  const text = sentence.text.normalize('NFC');
  const words = [...text.matchAll(COMPARISON_WORD)];
  if (words.length === 0) return true;
  const mentions = mentionsIn(text, assembled);
  const blanked = blankNames(text, namesOfElements(assembled), true);
  const cited = new Set(sentence.cites);
  const carries = (key: string): readonly RankedProperty[] => assembled.rankedValues?.get(key) ?? [];
  const objectsSoFar = new Set<Mention>();
  let lastObjects: Mention[] = [];
  let compared = 0;
  for (const word of words) {
    const at = word.index;
    const after = at + word[0].length;
    const stop = CLAUSE_END.exec(text.slice(after));
    const clauseEnd = stop === null ? text.length : after + stop.index;
    const adjective = word[1] !== undefined || word[2] !== undefined;
    const quantity = word[3] !== undefined;
    const greater = word[1] !== undefined || word[4] !== undefined || word[6] !== undefined || /^more$/iu.test(word[0]);
    const preposition = word[6] !== undefined || word[7] !== undefined;
    let objectStart = after;
    if (adjective || quantity) {
      const than = THAN.exec(text.slice(after, clauseEnd));
      if (than === null) continue;
      objectStart = after + than.index + than[0].length;
    }
    if (mentions === undefined) {
      if (adjective) return false;
      continue;
    }
    const objects = listFrom(text, mentions, objectStart, clauseEnd);
    const nextWord = words.find((other) => other.index > at);
    const objectsEnd = Math.min(clauseEnd, nextWord?.index ?? text.length);
    // `that of B`, `the score of B`: the object after a preposition or a verb may be introduced so
    if (!adjective && !quantity && objects.length > 0 && !/^\s*(?:(?:that|those|the\s+[\p{L}\p{N}_ -]{1,40}?)\s+of\s+)?$/iu.test(text.slice(objectStart, objects[0]?.index))) continue;
    if (quantity && objects.length === 0) continue;
    const subjects = subjectsBefore(text, mentions, at, objectsSoFar, lastObjects);
    if (subjects.length === 0) {
      if (mentions.some((mention) => mention.end <= at)) return false;
      continue;
    }
    const timeOnly = TIME_WORD.test(word[0]);
    const tail = blanked.slice(objectStart, clauseEnd);
    const sentenceStart = sentenceStartOf(text, at);
    const negated = NEGATION.test(blanked.slice(clauseStartOf(text, subjects[0]?.index ?? at), at));
    const anyNamedOf = (holders: readonly Mention[]): boolean => propertyWithin(blanked.slice(sentenceStart, clauseEnd), [...new Set(holders.flatMap((holder) => carries(holder.key).map((property) => property.key)))]) !== undefined;
    // the property is looked for among all ordered ones, so that a word of time beside a property that is no time is refused, not moved to another property
    const namedAmong = (keys: readonly string[]): string | undefined => propertyAfter(blanked, after, keys)?.key ?? propertyBefore(blanked.slice(0, at), at, keys)?.key ?? propertyWithin(blanked.slice(sentenceStart, clauseEnd), keys);
    const keyOf = (holders: readonly Mention[], fallback: boolean): string | undefined => {
      const named = namedAmong(sharedOrdered(holders.map((holder) => carries(holder.key)), false));
      if (named !== undefined) return !timeOnly || holders.every((holder) => TIME_CLASSES.has(orderedValue(carries(holder.key), named)?.dataClass ?? '')) ? named : undefined;
      const candidates = sharedOrdered(holders.map((holder) => carries(holder.key)), timeOnly);
      return fallback && candidates.length === 1 ? candidates[0] : undefined;
    };
    if (objects.length === 0) {
      const ownKeys = sharedOrdered(subjects.map((subject) => carries(subject.key)), false);
      const named = namedAmong(ownKeys);
      const anyNamed = named !== undefined || anyNamedOf(subjects);
      const key = keyOf(subjects, true);
      const figure = key === undefined ? undefined : writtenValueOf(tail, 0, orderedValue(carries(subjects[0]?.key ?? ''), key)?.dataClass ?? 'number');
      const overSet = OVER_A_SET.test(tail);
      if (figure?.value === undefined && !overSet && !anyNamed) continue;
      compared += 1;
      if (compared > MOST_COMPARISONS || overSet || key === undefined || figure?.value === undefined || negated) return false;
      for (const subject of subjects) {
        const left = orderedValue(carries(subject.key), key);
        if (!cited.has(subject.key) || left === undefined) return false;
        const order = compareValues(left.dataClass, left.value, figure.value);
        if (greater ? order <= 0 : order >= 0) return false;
      }
      continue;
    }
    const all = [...subjects, ...objects];
    if (preposition && namedAmong(sharedOrdered(all.map((holder) => carries(holder.key)), false)) === undefined && !anyNamedOf(all)) continue;
    compared += 1;
    if (compared > MOST_COMPARISONS || negated) return false;
    for (const object of objects) objectsSoFar.add(object);
    lastObjects = objects;
    // a name after the list and before the next comparison (`than A and than B`) is an object the list did not take in
    const lastOfList = objects[objects.length - 1];
    if (lastOfList !== undefined && mentions.some((mention) => mention.index >= lastOfList.end && mention.end <= objectsEnd && !objects.includes(mention))) return false;
    if (all.some((mention) => !cited.has(mention.key)) || new Set(all.map((mention) => mention.key)).size !== all.length) return false;
    const key = keyOf(all, !quantity);
    if (key === undefined) return false;
    for (const subject of subjects) {
      for (const object of objects) {
        const left = orderedValue(carries(subject.key), key);
        const right = orderedValue(carries(object.key), key);
        if (left === undefined || right === undefined || left.dataClass !== right.dataClass) return false;
        const order = compareValues(left.dataClass, left.value, right.value);
        if (greater ? order <= 0 : order >= 0) return false;
      }
    }
  }
  return true;
}
