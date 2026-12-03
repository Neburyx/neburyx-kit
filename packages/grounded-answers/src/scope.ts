import { occursWhole, words } from './lines.ts';
import { blankNames, rankingWordsIn } from './ranking.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { BETWEEN_NAMES, ESCAPED, namesOfElements, namesOfKey } from './counts.ts';
import { ELEMENT_KEY } from './compared.ts';
import { withoutQuoted } from './absence.ts';

/** The elements of one type that a sentence limits itself to, as the checks of a ranking and of a comparison can verify: the set, and the sentence with the names of an enumerated list blanked. */
interface Scope {
  readonly type: string;
  readonly keys: readonly string[];
  readonly outside?: string;
}

const LIST_INTRO = '(?:of|among|amongst|between|out of)\\s+(?:(?:the|these|those)\\s+)?(?:[\\p{L}\\p{N}_-]+\\s+){0,2}?';

/** The words between two positions of a text, nothing when a mark of the end of a clause, or a word that joins another clause (`and`, `but`, `while`, `whereas`, `or`), stands between them. */
function wordsBetween(text: string, from: number, to: number): number | undefined {
  const between = text.slice(from, to);
  if (/[.;:!?]/u.test(between) || /(?<![\p{L}\p{N}_-])(?:and|but|while|whereas|or)(?![\p{L}\p{N}_-])/iu.test(between)) return undefined;
  return (between.match(/[\p{L}\p{N}_-]+/gu) ?? []).length;
}

/** Whether a stretch of a sentence (a list of names, a phrase of a read) stands at a ranking word: after it with at most `after` words between, or before it with at most `before`, in the same clause. A stretch elsewhere (`the sender of A and B`) limits nothing the ranking says. */
function standsAtRanking(unnamed: string, start: number, end: number, after: number, before: number): boolean {
  return rankingWordsIn(unnamed).some((statement) => {
    const following = wordsBetween(unnamed, statement.end, start);
    const preceding = wordsBetween(unnamed, end, statement.index);
    return (statement.end <= start && following !== undefined && following <= after) || (statement.index >= end && preceding !== undefined && preceding <= before);
  });
}

/** What may follow a set a ranking is limited to (a list, a read): the end of a clause, the figure asserted, or the verb that names the holder. Another noun phrase, `and the rest`, `or any widget in the view` widens the set. */
const CLOSES_A_SET = /^\s*(?:$|[,.;]|[-+]?\d|(?:is|are|was|were|has|have|had|belongs|goes)(?![\p{L}\p{N}_-]))/iu;

/** Words after a scope that open or add another set (`and of the rest`, `as in the view`, `more than any`, `elsewhere`): the set the sentence limited itself to is then widened. What follows a scope is the figure, a name and linking words. */
const WIDENS_AFTER = /(?<![\p{L}\p{N}_-])(?:and|or|as|also|too|plus|elsewhere|rest|others|remaining|than|more|whole|entire|everywhere|any|all|every|each|throughout|including|of|among|across|within|in|from)(?![\p{L}\p{N}_-])/iu;

/** A list at the ranking, in one of two fixed forms: after the ranking word (`the latest of A, B and C`, a property between, at most three words) and closed as a set; or opening the sentence (`Among A, B and C, C has the largest`), closed by a comma, with nothing after the ranking that opens another set. */
const attachedToRanking = (unnamed: string, listStart: number, listEnd: number): boolean => {
  const opening = unnamed.slice(0, listStart).trim() === '';
  const closed = /^\s*,/u.test(unnamed.slice(listEnd));
  const after = rankingWordsIn(unnamed).some((statement) => statement.end <= listStart && (wordsBetween(unnamed, statement.end, listStart) ?? Infinity) <= 3);
  if (after) return CLOSES_A_SET.test(unnamed.slice(listEnd)) && !WIDENS_AFTER.test(unnamed.slice(listEnd));
  return opening && closed && standsAtRanking(unnamed, listStart, listEnd, 0, 5) && !WIDENS_AFTER.test(unnamed.slice(listEnd));
};

/**
 * A sentence that names the set it ranks or compares in full (`the latest of A, B and C is B`) is about that set and says nothing of the other elements of the type. The set is the elements named in a list that follows `of`, `among`
 * or `between`, when each name of the list is of a cited element of one type, and there are two or more.
 */
export function enumeratedScope(sentence: Sentence, assembled: CheckedText): Scope | undefined {
  const types = assembled.elementTypes;
  const names = namesOfElements(assembled);
  if (types === undefined || names.length === 0) return undefined;
  const text = sentence.text.normalize('NFC');
  const name = `(?<![\\p{L}\\p{N}_-])(?:${names.map(ESCAPED).join('|')})(?![\\p{L}\\p{N}_-])`;
  const found = new RegExp(`(?<![\\p{L}\\p{N}_-])${LIST_INTRO}(${name}(?:${BETWEEN_NAMES}${name})+)`, 'iu').exec(text);
  const whole = found?.[1];
  if (found === null || whole === undefined) return undefined;
  const first = found.index + found[0].length - whole.length;
  // a list names each element once: a name that comes again is the subject of what follows (`Among A, B and C, C has the largest`), not a member
  const seen = new Set<string>();
  const repeat = [...whole.matchAll(new RegExp(name, 'giu'))].find((mention) => seen.size === seen.add(mention[0].toLowerCase()).size);
  const list = repeat === undefined ? whole : whole.slice(0, repeat.index).replace(/[\s,;&()]*(?:(?:and|to|through)\s*)?$/iu, '');
  if (!attachedToRanking(text.replace(new RegExp(name, 'giu'), (mention) => ' '.repeat(mention.length)), found.index, first + list.length)) return undefined;
  const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
  const cited = [...new Set(sentence.cites)].filter((key) => ELEMENT_KEY.test(key) && !lines.has(key) && types.has(key));
  const listed = cited.filter((key) => namesOfKey(key, assembled).some((own) => own !== '' && occursWhole(own, list)));
  const kinds = new Set(listed.map((key) => types.get(key)));
  const [type] = kinds;
  if (type === undefined || kinds.size !== 1 || listed.length < 2) return undefined;
  const everyNameIsOfOne = [...list.matchAll(new RegExp(name, 'giu'))].every((mention) => listed.some((key) => namesOfKey(key, assembled).some((own) => own.toLowerCase() === mention[0].toLowerCase())));
  if (!everyNameIsOfOne) return undefined;
  return { type, keys: listed, outside: `${text.slice(0, first)}${' '.repeat(list.length)}${text.slice(first + list.length)}` };
}

const NOUN_RUN = String.raw`(?:(?!(?:not|besides|except|excluding|excluded|apart|other|others|without|outside|beyond|but)(?![\p{L}\p{N}_-]))[\p{L}\p{N}_-]+\s+){0,3}?`;

const READ_END = String.raw`(?:read|reads|result|results)(?![\p{L}\p{N}_-])`;

const READ_SET = String.raw`(?:the|these|those)\s+${NOUN_RUN}(?:(?:shown|listed|found|returned)\s+)?in\s+the\s+${READ_END}`;

const READ_SET_SHOWN = String.raw`(?:the|these|those)\s+${NOUN_RUN}the\s+(?:read|reads|result|results)\s+(?:shows?|lists?|listed|returned|returns?|found)(?![\p{L}\p{N}_-])`;

/**
 * Whether a sentence limits its ranking to what a read listed, in one of two fixed forms: `the largest <property> among the <nouns> in the read` (the ranking word, then `of`, `among` or `out of` and the set the read listed), or an opening
 * `Among the <nouns> the read shows, <the ranking clause>`. A read phrase anywhere else (after the figure, in an earlier clause, describing the element) limits nothing, and the ranking is over every element of the type.
 */
function readLimited(spoken: string): boolean {
  const after = new RegExp(String.raw`(?<![\p{L}\p{N}_-])(?:of|among|out of)\s+${READ_SET}`, 'iu').exec(spoken);
  if (after !== null && standsAtRanking(spoken, after.index, after.index + after[0].length, 3, -1) && CLOSES_A_SET.test(spoken.slice(after.index + after[0].length)) && !WIDENS_AFTER.test(spoken.slice(after.index + after[0].length))) return true;
  const property = new RegExp(String.raw`(?<![\p{L}\p{N}_-])in\s+the\s+${READ_END}`, 'iu').exec(spoken);
  if (property !== null && standsAtRanking(spoken, property.index, property.index + property[0].length, 1, -1) && CLOSES_A_SET.test(spoken.slice(property.index + property[0].length)) && !WIDENS_AFTER.test(spoken.slice(property.index + property[0].length))) return true;
  const opening = new RegExp(String.raw`^\s*(?:(?:of|among)\s+(?:${READ_SET}|${READ_SET_SHOWN})|in\s+the\s+${READ_END})\s*,`, 'iu').exec(spoken);
  return opening !== null && standsAtRanking(spoken, 0, opening[0].length, -1, 5) && !WIDENS_AFTER.test(spoken.slice(opening[0].length));
}

/**
 * A sentence that limits itself to a read (`in the read`, `the read shows`) and cites every element of the type that the read listed is about what that read listed: a ranking or a comparison of it is judged over those elements,
 * not over the elements of the type that other reads and the view hold. Only when one read does so. With more, the read the sentence means is the one whose line it cites, if it cites exactly one of their lines and no element of the
 * type that another of them listed and that one did not (an expansion lists the element it started from again, so a read that ranked an element is joined by the one that read on from it); otherwise it is not known.
 */
function readScope(sentence: Sentence, assembled: CheckedText, type: string): Scope | undefined {
  const types = assembled.elementTypes;
  if (types === undefined) return undefined;
  const cited = new Set(sentence.cites);
  // an element's own title may hold the word `read`: what names an element is no mention of a read
  const unnamed = blankNames(sentence.text.normalize('NFC'), namesOfElements(assembled), true);
  const spoken = withoutQuoted(unnamed);
  const limited = readLimited(spoken);
  const matching = [...(assembled.readElements ?? [])].flatMap(([read, listed]) => {
    const members = listed.filter((key) => types.get(key) === type);
    return /^s\d+$/u.test(read) && members.length > 0 && members.every((key) => cited.has(key)) && limited ? [{ read, members }] : [];
  });
  const [only] = matching;
  if (matching.length < 2) return only === undefined ? undefined : { type, keys: only.members };
  const named = matching.filter(({ read }) => cited.has(read));
  const [meant] = named;
  if (meant === undefined || named.length > 1) return undefined;
  const ofAnother = matching.some(({ members }) => members.some((key) => cited.has(key) && !meant.members.includes(key)));
  return ofAnother ? undefined : { type, keys: meant.members };
}

/** The set a sentence limits a ranking or a comparison of the elements of a type to, when it does so in a way that can be checked. */
export const scopeOf = (sentence: Sentence, assembled: CheckedText, type: string): Scope | undefined => {
  const listed = enumeratedScope(sentence, assembled);
  return listed?.type === type ? listed : readScope(sentence, assembled, type);
};
