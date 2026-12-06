import { QUOTED } from './patterns.ts';
import { words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';

/** The sentence without its quoted spans: a quoted title is a name the name check judges, and is no statement. */
export const withoutQuoted = (text: string): string => text.normalize('NFC').replace(QUOTED, (quoted) => ' '.repeat(quoted.length));

/** A text as words, lower case: the capitals inside a key and the underscores are word breaks, so that `amountValue`, `amount_value` and `amount value` are one phrase. */
export const flatten = (text: string): string => text.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replaceAll('_', ' ').toLowerCase().replace(/\s+/gu, ' ');

/** The clause of a text that holds a position. */
export const clauseAt = (text: string, at: number): string => {
  const start = Math.max(text.lastIndexOf(',', at), text.lastIndexOf(';', at), text.lastIndexOf('.', at), text.lastIndexOf(' but ', at), -1) + 1;
  const ends = [',', ';', '.', ' but '].map((mark) => text.indexOf(mark, at)).filter((end) => end >= 0);
  return text.slice(start, ends.length === 0 ? undefined : Math.min(...ends));
};

/** The clauses of a sentence: its punctuation and the words that turn it. */
export const clausesOf = (text: string): string[] => text.split(/[.;:!?,]+|(?<![\p{L}\p{N}_-])(?:but|and yet|although)(?![\p{L}\p{N}_-])/iu).filter((clause) => clause.trim() !== '');

export const NEGATION = /(?<![\p{L}\p{N}_-])(?:no|none|not|never|without|cannot|nothing)(?![\p{L}\p{N}_-])|n['\u2019]t(?![\p{L}])/iu;

const PRESENCE_WORDS = '(?:in view|in the view|on screen|shown|show|shows|listed|lists?|appears?|named|visible|present|holds?|held|loaded|read|returned|returns?|given|provided|stated|reported|recorded|found|available|included)';

/** A negation followed within a few words by a word of presence: the sentence says something is absent or not shown. Words of the language, never of a domain. */
const BETWEEN = '(?:\\s+(?!(?:and|or|but)(?![\\p{L}\\p{N}_-]))\\S+){0,4}?';

export const ABSENT_CLAUSE = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:no|none|not|never|without|cannot|nothing)(?![\\p{L}\\p{N}_-])${BETWEEN}\\s+${PRESENCE_WORDS}(?![\\p{L}\\p{N}_-])|n['\\u2019]t${BETWEEN}\\s+${PRESENCE_WORDS}(?![\\p{L}\\p{N}_-])|(?<![\\p{L}\\p{N}_-])(?:shows?|lists?|holds?|contains?|has|have|names?)\\s+(?:\\S+\\s+){0,2}?(?:no|none)(?![\\p{L}\\p{N}_-])`, 'iu');

/** A negation that is a quantifier (`no`, `none`, `nothing`, `neither`, `nor`, `not any`): what follows it is said to be absent. `not` alone negates a verb (`was not covered`) and states no absence. */
export const DENIES = /(?<![\p{L}\p{N}_-])(?:no|none|nothing|neither|nor|zero|absent|missing|lacks?|lacking|(?:not|n['\u2019]t)(?:\s+\S+){0,2}?\s+any)(?![\p{L}\p{N}_-])/iu;

/** `no` and `not` that bound or compare rather than deny (`no more than 4`, `no fewer`, `no other than`, `no doubt`, `not only`): taken out of a clause before it is read as an absence. */
const BOUND_WORDS = /(?<![\p{L}\p{N}_-])(?:no|not)\s+(?:more|fewer|less|longer|later|earlier|other|doubt|one|only|[\p{L}]+er(?:\s+[\p{L}]+){0,2}?\s+than)(?![\p{L}\p{N}_-])/giu;

/** A clause with its bounds taken out. */
export const withoutBounds = (clause: string): string => clause.replace(BOUND_WORDS, (found) => ' '.repeat(found.length));

/** Words that say a part was not run or not covered: a clause that names only such parts with them is an honest statement of what was not examined, and states no absence. */
const NOT_COVERED = /(?<![\p{L}\p{N}_-])(?:(?:not|n['\u2019]t)\s+(?:be\s+|been\s+|yet\s+)?(?:run|ran|covered|reached|examined|analy[sz]ed|available|returned|computed|completed?|finished|checked)|stopped|skipped|cancell?ed|timed\s+out|incomplete|partial(?:ly)?|in\s+part|unfinished|uncovered)(?![\p{L}\p{N}_-])/iu;

/** The kinds of element, which are words of the product and of no domain, with the forms a sentence uses. */
export const KIND_FORMS: readonly (readonly [string, RegExp])[] = [
  ['relationship', /relationships?|links?/iu],
  ['entity', /entit(?:y|ies)/iu],
  ['element', /elements?/iu],
];

const PLACE_PREPOSITION = '(?:between|among|amongst|across|within)';

/** What a line of the server states about a kind: the number shown, from `<n> relationships shown`; `no relationship listed`; and the exact number of a degree read, from `all relationship ends <n> (exact)`. */
export function statedOfKind(line: string, forms: RegExp, kind: string): number | undefined {
  const shown = new RegExp(`(\\d+) (?:${forms.source}) shown`, 'iu').exec(line);
  if (shown?.[1] !== undefined) return Number(shown[1]);
  if (kind !== 'relationship') return undefined;
  const ends = /all relationship ends (\d[\d,]*) \(exact\)/iu.exec(line)?.[1];
  if (ends !== undefined) return Number(ends.replaceAll(',', ''));
  return /no relationship listed/iu.test(line) ? 0 : undefined;
}

export const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** A pattern for a flattened word or phrase, in its singular or its plural: the plural is made of the word, then each part is escaped. */
export function termPattern(word: string): string {
  const escape = (part: string): string => escapeRegex(part).replace(/ /gu, '\\s+');
  return word.endsWith('y') ? `(?:${escape(word)}|${escape(word.slice(0, -1))}ies)` : `${escape(word)}(?:s|es)?`;
}

/** Whether a term (a type, a kind, or a property key as words) occurs in a text as a whole word or phrase, in its singular or its plural; both are flattened alike. */
export function termIn(term: string, text: string): boolean {
  const word = flatten(term).trim();
  if (word === '') return false;
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${termPattern(word)}(?![\\p{L}\\p{N}_-])`, 'iu').test(flatten(text));
}

/** The types of the elements sent, by their words, with their kind. */
export const typesSent = (assembled: CheckedText): { readonly type: string; readonly word: string }[] => [...new Set(assembled.elementTypes?.values() ?? [])].map((type) => ({ type, word: flatten(type.replace(/^(?:entity|relationship) /u, '')).trim() }));

/** Whether a clause denies a type outright (`no gadgets are shown`, `gadgets are not in view`), as against denying what is related to it (`the receiving gadgets are not shown`). */
function deniesOutright(word: string, clause: string): boolean {
  const noun = termPattern(word);
  return new RegExp(`(?<![\\p{L}\\p{N}_-])(?:no|none|without)\\s+(?:(?:any|other)\\s+)?${noun}(?![\\p{L}\\p{N}_-])|(?<![\\p{L}\\p{N}_-])${noun}\\s+(?:are|is)\\s+not\\s+(?:shown|in view|listed)`, 'iu').test(clause);
}

/**
 * Whether a clause of absence names only parts that the cited lines examined in full. A line the host gave parts for covers an absence only within a part it examined in full: the clause must name such a part, and naming a part
 * that a cited line examined in part or not at all (a run that did not happen, stopped or left the part out) refuses it, whatever another line says of the same name. A clause that names no part says nothing that the coverage backs.
 */
function partsCoverAbsence(clause: string, parted: readonly (readonly { readonly name: string; readonly examined: string }[])[], previous: string, sentence: string): boolean {
  const namedIn = (text: string): { readonly name: string; readonly examined: string }[] => parted.flatMap((parts) => parts.filter((part) => termIn(part.name, text)));
  const own = namedIn(clause);
  const before = namedIn(previous);
  // a clause that names no part speaks of the part the clause before it names (`spread: none`), or else of the parts the rest of the sentence names (`the burst part was not run, so its results are not available`)
  const named = own.length > 0 ? own : before.length > 0 ? before : namedIn(sentence);
  if (named.length > 0 && named.every((part) => part.examined === 'full')) return true;
  // `the burst part was not run`, `its results are not available`: names only parts not examined in full, says so, and denies nothing with a quantifier
  return named.length > 0 && named.every((part) => part.examined !== 'full') && NOT_COVERED.test(clause) && !DENIES.test(clause);
}

/**
 * A sentence that says something is absent or not shown rests on a line of the server (a read, or the coverage of the view), because no element can hold an absence. What it says is absent is checked against that line: a kind
 * (relationship, entity, element) needs a cited line that states none of it, and a line that states some refuses it; a type is refused by a cited read that listed an element of it. When a cited line carries the parts of what
 * was examined, the clause must also name a part examined in full, and no part examined in part or not at all.
 */
export function absenceHolds(sentence: Sentence, assembled: CheckedText): boolean {
  const clauses = clausesOf(withoutQuoted(sentence.text));
  const served = sentence.cites.filter((cite) => assembled.readKeys?.has(cite) === true);
  const parted = served.flatMap((cite) => {
    const parts = assembled.readParts?.get(cite);
    return parts === undefined ? [] : [parts];
  });
  // beside a line with parts, a clause that denies with a quantifier (`no spread or burst`, `found nothing`) is an absence too, though no word of presence follows
  const spoken = withoutQuoted(sentence.text);
  if (parted.length > 0 && clauses.map(withoutBounds).some((clause, position) => (ABSENT_CLAUSE.test(clause) || DENIES.test(clause)) && !partsCoverAbsence(clause, parted, clauses[position - 1] ?? '', spoken))) return false;
  const absent = clauses.filter((clause) => ABSENT_CLAUSE.test(clause));
  if (absent.length === 0) return true;
  if (served.length === 0) return false;
  for (const clause of absent) {
    const negation = Math.max(0, clause.search(NEGATION));
    // a clause that names no kind but after a place word (`nothing is shown among the relationships`) denies that kind
    const placeOnly = !KIND_FORMS.some(([, forms]) => new RegExp(`(?<![\\p{L}\\p{N}_-])(?<!${PLACE_PREPOSITION}\\s+(?:(?:the|these|those|its|their)\\s+)?)(?:${forms.source})(?![\\p{L}\\p{N}_-])`, 'iu').test(clause.slice(negation)));
    for (const [kind, forms] of KIND_FORMS) {
      // a kind after a preposition is the place of what is denied (`no relationship is given between the elements`), not what is denied
      const named = new RegExp(`(?<![\\p{L}\\p{N}_-])${placeOnly ? '' : `(?<!${PLACE_PREPOSITION}\\s+(?:(?:the|these|those|its|their)\\s+)?)`}(?:${forms.source})(?![\\p{L}\\p{N}_-])`, 'iu').test(clause.slice(negation));
      // a kind that is the subject of the negation (`relationships are not shown`) is what is denied; one before a verb (`the elements do not show`) only looks
      const subject = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${forms.source})\\s+(?:(?:are|is)\\s+)?$`, 'iu').test(clause.slice(0, negation));
      if (!named && !subject) continue;
      const stated = served.flatMap((cite) => statedOfKind(assembled.lines.get(cite) ?? '', forms, kind) ?? []);
      if (stated.length === 0 || stated.some((count) => count > 0)) return false;
    }
    const aboutRead = READ_NOUN.test(flatten(clause));
    for (const { type, word } of typesSent(assembled)) {
      if (!deniesOutright(word, flatten(clause))) continue;
      const scope = aboutRead ? served.flatMap((cite) => assembled.readElements?.get(cite) ?? []) : [...(assembled.elementTypes?.keys() ?? [])].filter((key) => assembled.readKeys?.has(key) !== true);
      if (scope.some((key) => assembled.elementTypes?.get(key) === type)) return false;
    }
  }
  return true;
}

/** The keys of the cited elements, those of the lines of a read or a meaning left out. */
export function citedElements(sentence: Sentence, assembled: CheckedText): string[] {
  const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
  return [...new Set(sentence.cites)].filter((key) => !lines.has(key) && assembled.elementTypes?.has(key) === true);
}

export const READ_NOUN = /(?<![\p{L}\p{N}_-])(?:read|reads|result|results)(?![\p{L}\p{N}_-])/iu;
