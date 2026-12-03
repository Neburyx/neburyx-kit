import { occursWhole, words } from './lines.ts';
import { CARDINAL_WORDS } from './patterns.ts';
import { NEGATION, citedElements, flatten, termIn, termPattern, withoutQuoted } from './absence.ts';
import { type CheckedText, type EntityEnd, type RankedProperty, type Sentence } from './types.ts';
import { ESCAPED, elementTypeName, namesOfElements, namesOfKey, typeWordLength } from './counts.ts';
import { WB, WE, mayHold, subwordsOf } from './ranking.ts';
import { NUMBER_TENS, NUMBER_UNITS, numberWordValue, partsOfInstant } from './numbers.ts';
import { ORDERED_CLASSES, TIME_CLASSES, decimalKey, temporalKey } from './ordered.ts';
import { SENTENCE_OPENERS, STRUCTURAL_VOCABULARY } from './names.ts';

/** The most statement words of one sentence that are read: a sentence with more is removed as a comparison, since the check would take time that grows far faster than its length. */
const MOST_STATEMENTS = 20;

/** How many clauses back a statement looks for what it is about; what is not found within them is treated as not named. */
const MOST_CLAUSES_BACK = 20;

/** The longest text after `differ in` that is read, in characters: a list of more than one item followed by more text than this is removed as a comparison. */
const LONGEST_LIST = 600;

/** The most items of a list after `differ in` that are read: a longer list is removed as a comparison. */
const MOST_LISTED = 20;

/** The words that say elements differ, are the same or share something: words of the language, never of a domain. A word joined to another before it (`co-shared`) is no statement. */
const STATEMENT_WORD = /(?<![\p{L}\p{N}_-])(differ(?:s|ed|ing|ently|ences?|ent)?|distinct|var(?:y|ies|ied|ying)|same|identical|alike|shar(?:e|es|ed|ing)|in common|common to)(?![\p{L}\p{N}_])/giu;

type StatementKind = 'differ' | 'same' | 'share';

const kindOfStatement = (word: string): StatementKind => (/^(?:differ|distinct|var)/u.test(word) ? 'differ' : /^(?:same|identical|alike)/u.test(word) ? 'same' : 'share');

/** Where a clause ends: a mark of punctuation that is not inside a number, or a word that turns the sentence. */
const CLAUSE_BREAK = /[;!?]|[.,:](?!\d)|(?<![\p{L}\p{N}_-])(?:but|although|and yet)(?![\p{L}\p{N}_-])/giu;

interface Span {
  readonly start: number;
  readonly end: number;
}

function clauseSpanAt(text: string, at: number): Span {
  let start = 0;
  for (const found of text.matchAll(CLAUSE_BREAK)) {
    // a position inside the break itself belongs to the clause it ends, so that stepping back from a clause always moves back
    if (found.index + found[0].length > at) return { start, end: found.index };
    start = found.index + found[0].length;
  }
  return { start, end: text.length };
}

const PHRASE_WORD = /[\p{L}\p{N}_]+/gu;

const KNOWING = '(?:show|shows|shown|say|tell|know|known|see|seen|establish|established|answer|answered|identify|identified|state|stated|read|retrieve|retrieved)';

const CANNOT_TELL = new RegExp(`(?:(?<![\\p{L}\\p{N}_-])(?:cannot|can not|could not|does not|do not|did not|not|never)|n['\\u2019]t)\\s+(?:(?:yet|be|been|fully)\\s+)*${KNOWING}(?![\\p{L}\\p{N}_-])`, 'giu');

/** `no … is shown`: a span that a negation opens and a verb of knowing ends, within one clause. */
const NONE_TOLD = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:no|nothing|none)(?![\\p{L}\\p{N}_-])[^.;]{0,160}?(?<![\\p{L}\\p{N}_-])(?:is|are|was|were|can be|could be)\\s+(?:(?:yet|fully)\\s+)?${KNOWING}(?![\\p{L}\\p{N}_-])`, 'giu');

/** A word that opens another assertion: what stands across it from a negated verb is not what the verb denies. */
const ANOTHER_ASSERTION = /(?<![\p{L}\p{N}_-])(?:and|so|which|while|whereas|yet)(?![\p{L}\p{N}_-])/iu;

/** The words that may stand before a statement word inside the subject of a verb (`so a shared … cannot be seen`). */
const SUBJECT_LEAD: ReadonlySet<string> = new Set(['so', 'and', 'but', 'thus', 'therefore', 'hence', 'a', 'an', 'the', 'any', 'such', 'these', 'those', 'their', 'its', 'whether', 'also', 'then']);

/**
 * Whether the statement word of a clause stands where the clause only says that it cannot be told, or is not shown: after `whether` or `if`, on either side of a negated verb of showing or knowing with no other assertion between,
 * or inside a `no … is shown`. Such words assert nothing of the elements and are judged as before.
 */
function saysItCannotBeTold(clause: string, statementAt: number, written: string): boolean {
  if (/(?<![\p{L}\p{N}_-])(?:whether|if)(?![\p{L}\p{N}_-])/iu.test(clause.slice(0, statementAt))) return true;
  const joined = (from: number, to: number): boolean => from <= to && !ANOTHER_ASSERTION.test(clause.slice(from, to));
  // a verb after the statement word denies it only where the word is in the verb's subject: nothing but linking words before it, and no relative word between them
  // read as written: a name before the statement word, blanked elsewhere, is the subject of an assertion
  const inSubject = (verbAt: number): boolean => [...written.slice(0, statementAt).matchAll(PHRASE_WORD)].every(([word]) => SUBJECT_LEAD.has(word.toLowerCase())) && !/(?<![\p{L}\p{N}_-])(?:that|who|whom|whose|which)(?![\p{L}\p{N}_-])/iu.test(clause.slice(statementAt, verbAt));
  const denied = [...clause.matchAll(CANNOT_TELL)].some((found) => joined(found.index + found[0].length, statementAt) || (joined(statementAt, found.index) && inSubject(found.index)));
  return denied || [...clause.matchAll(NONE_TOLD)].some((found) => found.index <= statementAt && statementAt < found.index + found[0].length && joined(statementAt, found.index + found[0].length));
}

/** The fixed phrases by which a sentence says it speaks of what was read or shown. */
const LIMITED_TO_READ = /(?<![\p{L}\p{N}_-])(?:in view|in the view|on screen|shown|in the reads?|that were read|among those read|(?:in|within) (?:this|that) sample|sampled)(?![\p{L}\p{N}_-])/iu;

/** Words that point at a named few (`these three`, `among these`, `none of them`): they limit a statement only where no read listed what it rests on, since the check is not told how a read was filtered. */
const POINTED_FEW = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:(?:these|those)\\s+(?:\\d+|${CARDINAL_WORDS})|among (?:these|those)|of them|of the (?:\\d+|${CARDINAL_WORDS}) [\\p{L}]+ read)(?![\\p{L}\\p{N}_-])`, 'iu');

/** What a line writes for a count that is not exact. */
const NOT_EXACT = /\u2265|~|(?<![\p{L}\p{N}_-])(?:lower bound|estimated|not known|unknown)(?![\p{L}\p{N}_-])/iu;

/** The finding of a read that states its count as exact. */
const EXACT_FINDING = /(?<!not )(?<![\p{L}\p{N}_-])exact(?![\p{L}\p{N}_-])/iu;

/** The words that end the noun phrase a statement word governs. */
const PHRASE_STOP: ReadonlySet<string> = new Set(['for', 'among', 'amongst', 'between', 'with', 'as', 'and', 'or', 'nor', 'but', 'they', 'them', 'it', 'its', 'their', 'is', 'are', 'was', 'were', 'has', 'have', 'had', 'by', 'to', 'from', 'than', 'so', 'because', 'which', 'who', 'whose', 'when', 'while', 'where', 'in', 'on', 'at', 'across', 'within', 'of', 'do', 'does', 'did', 'not', 'each', 'all', 'both', 'every']);

/** Words of a noun phrase that name nothing by themselves. */
const FILLER: ReadonlySet<string> = new Set(['a', 'an', 'the', 'that', 'this', 'these', 'those', 'one', 'any', 'no', 'same', 'single', 'also', 'only', 'other', 'own', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'its', 'their', 'they', 'them', 'some', 'several']);

interface Word {
  readonly text: string;
  readonly index: number;
}

const wordsAt = (text: string, span: Span): Word[] => [...text.slice(span.start, span.end).matchAll(PHRASE_WORD)].map((found) => ({ text: found[0], index: span.start + found.index }));

/** The noun phrase that follows a statement word: up to six words, ended by a word that opens something else; `kind of` and `type of` go on past their `of`. */
function phraseAfter(text: string, from: number, until: number, statement: string): Word[] {
  const out: Word[] = [];
  const words = wordsAt(text, { start: from, end: until });
  // `differ in <property>`, `identical in their <property>`: what is compared follows the `in`
  const skip = /^(?:differ|var|identical|alike|same)/u.test(statement) && words[0]?.text.toLowerCase() === 'in' ? (/^(?:their|its)$/iu.test(words[1]?.text ?? '') ? 2 : 1) : 0;
  for (const word of words.slice(skip)) {
    const lower = word.text.toLowerCase();
    const afterKind = lower === 'of' && /^(?:kind|type|sort)$/iu.test(out[out.length - 1]?.text ?? '');
    if ((PHRASE_STOP.has(lower) && !afterKind) || out.length === 6) break;
    out.push(word);
  }
  return out;
}

/** The English endings by which a word is made from a stem of a relationship type's word, to name an end of it. */
const ROLE_ENDINGS: ReadonlySet<string> = new Set(['t', 'd', 's', 'ed', 'e', 'es', 'er', 'ers', 'or', 'ors', 'ee', 'ees', 'ing', 'der', 'ders', 'ding']);

const ENDS_LIKE_A_ROLE = /(?:er|or|ee|ing)s?$/u;

const PREPOSITIONS: ReadonlySet<string> = new Set(['by', 'to', 'at', 'of', 'in', 'on', 'from', 'with', 'for', 'under', 'over', 'as', 'into']);

/** The relationship types a word names an end of: the word is the type's words, or a stem of one of them with a fixed ending. */
function relationshipTypesNamedBy(word: string, types: readonly string[]): string[] {
  return types.filter((type) => {
    const whole = flatten(type).trim();
    if (word === whole) return true;
    return whole.split(' ').some((part) => {
      if (PREPOSITIONS.has(part)) return false;
      return [part, part.replace(/(?:ed|d|t|s)$/u, '')].some((stem) => stem.length >= 3 && word.startsWith(stem) && ROLE_ENDINGS.has(word.slice(stem.length)));
    });
  });
}

type Identity = string;

export const identityOf = ([type, id]: EntityEnd): Identity => `${type}\u0000${id}`;

const typeOfIdentity = (identity: Identity): string => identity.slice(0, identity.indexOf('\u0000'));

/** A sent relationship with both of its ends told. */
interface Link {
  readonly key: string;
  readonly type: string;
  readonly ends: readonly [Identity, Identity];
}

/** One relationship type taken from one of its two sides: the links of it, each with the end the statement speaks of (near) and the connected one (far). */
interface Group {
  readonly type: string;
  readonly links: readonly { readonly key: string; readonly near: Identity; readonly far: Identity }[];
}

/** What every statement of a sentence is judged over. */
interface Evidence {
  readonly sentence: Sentence;
  readonly assembled: CheckedText;
  /** The sentence as written, and the same with quoted texts and the names of elements blanked, of the same length. */
  readonly text: string;
  readonly spoken: string;
  readonly cited: readonly string[];
  /** The entities sent that the sentence names, cited or not, with where it does. */
  readonly named: readonly { readonly key: string; readonly identity: Identity; readonly index: number; readonly end: number }[];
  readonly links: readonly Link[];
}

function evidenceOf(sentence: Sentence, assembled: CheckedText): Evidence {
  const text = sentence.text.normalize('NFC');
  const cited = citedElements(sentence, assembled);
  const mentions: { key: string; identity: Identity; index: number; end: number }[] = [];
  const entities = [...(assembled.elementTypes ?? [])].flatMap(([key, type]) => (type.startsWith('entity ') ? [key] : []));
  let spoken = text;
  for (const name of namesOfElements(assembled)) {
    if (!mayHold(spoken, name, true)) continue;
    spoken = spoken.replace(new RegExp(`${WB}${ESCAPED(name)}${WE}`, 'giu'), (found, index: number) => {
      // a name that a cited element and one not cited share is the cited one's
      const holders = entities.filter((key) => namesOfKey(key, assembled).includes(name));
      const own = holders.filter((key) => cited.includes(key));
      // an element is spoken of only where its name is written as it is: an id of one letter is not the article
      for (const key of found === name ? (own.length > 0 ? own : holders) : []) {
        const end = assembled.elementEnds?.get(key)?.[0];
        if (end !== undefined) mentions.push({ key, identity: identityOf(end), index, end: index + found.length });
      }
      return ' '.repeat(found.length);
    });
  }
  const links = [...(assembled.elementTypes ?? [])].flatMap(([key, type]): Link[] => {
    const [from, to] = assembled.elementEnds?.get(key) ?? [];
    return type.startsWith('relationship ') && from !== undefined && to !== undefined ? [{ key, type: type.slice('relationship '.length), ends: [identityOf(from), identityOf(to)] }] : [];
  });
  return { sentence, assembled, text, spoken: withoutQuoted(spoken), cited, named: mentions, links };
}

const NUMBER_SAID = `(\\d+|(?:${NUMBER_TENS.join('|')})(?:-(?:${NUMBER_UNITS.slice(1, 10).join('|')}))?|${NUMBER_UNITS.join('|')})`;

/** The number of elements a sentence says it speaks of (`these three`, `all 25`, `seven of them`, `eight links`), nothing when it says none, `several` when it says only that there are more than one. */
function statedCount(evidence: Evidence, nouns: readonly string[]): number | 'several' | undefined {
  // `no two` and `any two` speak of every pair, not of two elements
  const flat = flatten(evidence.spoken).replace(/(?<![\p{L}\p{N}_-])(?:no|any) (?:two|2)(?![\p{L}\p{N}_-])/giu, ' ');
  const noun = [...nouns.map((each) => termPattern(flatten(each).trim())), 'relationships?', 'links?', 'elements?', 'entit(?:y|ies)', 'of them', 'of these', 'of those'].join('|');
  const pointed = new RegExp(`${WB}(?:these|those|all|both)(?:\\s+of)?(?:\\s+(?:the|these|those))?\\s+${NUMBER_SAID}${WE}`, 'iu').exec(flat);
  const counted = new RegExp(`${WB}${NUMBER_SAID}(?:\\s+(?!of\\s)[\\p{L}_]+){0,2}?\\s+(?:${noun})${WE}`, 'iu').exec(flat);
  const said = pointed?.[1] ?? counted?.[1];
  if (said !== undefined) return Number(/^\d+$/u.test(said) ? said : numberWordValue(said));
  if (/(?<![\p{L}\p{N}_-])both(?![\p{L}\p{N}_-])/iu.test(flat)) return 2;
  return /(?<![\p{L}\p{N}_-])(?:several|some)(?![\p{L}\p{N}_-])/iu.test(flat) ? 'several' : undefined;
}

const countHolds = (stated: number | 'several' | undefined, actual: number): boolean => stated === undefined || (stated === 'several' ? actual >= 2 : stated === actual);

/** How a statement is meant: that two of the subjects are the same, that no two are, that not all are, that exactly two are not, or, for a denied difference, that all have one and the same. */
type Reading = 'same' | 'allDifferent' | 'notAllSame' | 'twoDifferent' | 'oneForAll';

/** A denial of a difference (`do not differ`, `no two … differ`, `do not have different …`), which says that all have the same; `not all differ` says something else and is not read. */
const DENIED_DIFFERENCE = /(?:(?:(?<![\p{L}\p{N}_-])(?:not|never)|n['\u2019]t)\s+(?:(?:have|has|be|appear to|seem to)\s+)?|(?<![\p{L}\p{N}_-])(?:no two|none)(?![\p{L}\p{N}_-])(?:(?!(?<![\p{L}])(?:and|or|but|while|which|so)(?![\p{L}]))[^,;.]){0,80}?)(?:differ|differs|different|distinct|vary|varies)(?![\p{L}\p{N}_])/iu;

/** How a statement of a clause reads, with its negation: only the forms listed are read, and any other negated statement is not (undefined). */
function readingOf(kind: StatementKind, word: string, clause: string, sentence: string): Reading | undefined {
  const flat = flatten(clause);
  const each = /(?<![\p{L}\p{N}_-])(?:each|one another)(?![\p{L}\p{N}_-])/iu.test(flatten(sentence));
  const negated = NEGATION.test(clause);
  if (kind === 'differ') {
    if (negated) return !/(?<![\p{L}\p{N}_-])not\s+all(?![\p{L}\p{N}_-])/iu.test(flat) && DENIED_DIFFERENCE.test(flat) ? 'oneForAll' : undefined;
    return word.startsWith('var') && !each ? 'notAllSame' : 'allDifferent';
  }
  if (!negated) return 'same';
  if (/(?<![\p{L}\p{N}_-])not\s+all(?![\p{L}\p{N}_-])/iu.test(flat)) return 'notAllSame';
  if (/(?<![\p{L}\p{N}_-])(?:no two|none)(?![\p{L}\p{N}_-])/iu.test(flat) || /(?<![\p{L}\p{N}_-])no\s+(?:\S+\s+){1,3}?(?:is|are)\s+(?:shared|the same)(?![\p{L}\p{N}_-])/iu.test(flat)) return 'allDifferent';
  return /(?:(?<![\p{L}\p{N}_-])not|n['’]t)\s+(?:(?:have|has|share|shares)(?![\p{L}\p{N}_-])|the same(?![\p{L}\p{N}_-]))/iu.test(flat) ? 'twoDifferent' : undefined;
}

/** The property keys the cited elements carry whose words stand whole in a phrase, in their singular or plural. */
function propertiesNamed(evidence: Evidence, phrase: string): string[] {
  const keys = [...new Set(evidence.cited.flatMap((key) => (evidence.assembled.rankedValues?.get(key) ?? []).map((entry) => entry.key)))];
  const flat = flatten(phrase);
  return keys.filter((key) => {
    const own = subwordsOf(key);
    return own.length > 0 && (new RegExp(`${WB}${termPattern(own.join(' '))}${WE}`, 'iu').test(own.join(' ') === '' ? '' : flat.replaceAll('-', ' ')) || new RegExp(`${WB}${ESCAPED(key)}(?:s|es)?${WE}`, 'u').test(phrase));
  });
}

/** What a statement compares: a property, the day of a moment, the kind of a link, or connected entities named by their type, a role word or the entity itself. */
type Aspect =
  | { readonly of: 'property'; readonly key: string; readonly end: number }
  | { readonly of: 'day' }
  | { readonly of: 'link' }
  | { readonly of: 'connected'; readonly entityType?: string; readonly relationshipType?: string; readonly nounAt?: Span };

/** The entity types of the mapping that the sent text holds, as elements or as the ends of relationships. */
const entityTypesSent = (evidence: Evidence): string[] => [...new Set([...evidence.assembled.elementEnds?.values() ?? []].flatMap((ends) => ends.map(([type]) => type)))];

/** The entities a sentence names for a statement: those of its clause where they stand; when it names none there, the one that follows it as an apposition (`the same widget, Gamma`); otherwise those of the last clause before it that names one. */
function namedFor(evidence: Evidence, span: Span, subjects: (mention: Evidence['named'][number]) => boolean): Evidence['named'] {
  const within = (each: Span): Evidence['named'] => evidence.named.filter((mention) => mention.index >= each.start && mention.index < each.end);
  const own = within(span).filter((mention) => !subjects(mention));
  if (own.length > 0) return own;
  const following = evidence.named.filter((mention) => mention.index >= span.end && /^[\s,:(]*$/u.test(evidence.text.slice(span.end, mention.index)));
  if (following.length > 0) return following;
  let earlier = span.start;
  for (let back = 0; earlier > 0 && back < MOST_CLAUSES_BACK; back += 1) {
    const before = clauseSpanAt(evidence.spoken, earlier - 1);
    const found = within({ start: before.start, end: earlier });
    if (found.length > 0) return found;
    earlier = before.start;
  }
  return [];
}

/** The aspect a noun phrase names: nothing when it names none, `untestable` when it names something the check cannot test. */
function aspectOf(evidence: Evidence, phrase: readonly Word[], pointed: boolean, named: Evidence['named']): Aspect | 'untestable' | undefined {
  const first = phrase[0];
  const last = phrase[phrase.length - 1];
  if (first === undefined || last === undefined) return undefined;
  const raw = evidence.text.slice(first.index, last.index + last.text.length);
  const flat = flatten(raw);
  if (/(?<![\p{L}\p{N}_-])(?:(?:kind|type|sort) of (?:link|relationship)|relationship type)s?(?![\p{L}\p{N}_-])/iu.test(flat)) return { of: 'link' };
  if (/(?<![\p{L}\p{N}_-])(?:day|date)s?(?![\p{L}\p{N}_-])/iu.test(flat) && propertiesNamed(evidence, raw).length === 0) return { of: 'day' };
  const entityTypes = entityTypesSent(evidence).filter((type) => termIn(type, flat));
  const properties = propertiesNamed(evidence, raw);
  const [property] = properties;
  if (property !== undefined) {
    if (properties.length > 1) return 'untestable';
    // the words of the property end where its last word stands, wherever the phrase goes on
    const lastOwn = subwordsOf(property).at(-1) ?? '';
    const ending = phrase.findLast((word) => subwordsOf(word.text).some((part) => new RegExp(`^${termPattern(lastOwn)}$`, 'iu').test(part))) ?? last;
    return { of: 'property', key: property, end: ending.index + ending.text.length };
  }
  const relationshipTypes = [...new Set(evidence.links.map((link) => link.type))];
  let entityType: string | undefined;
  let relationshipType: string | undefined;
  let other: Word | undefined;
  for (const word of phrase) {
    const lower = word.text.toLowerCase();
    if (FILLER.has(lower)) continue;
    const type = entityTypes.find((candidate) => flatten(candidate).trim().split(' ').some((part) => new RegExp(`^${termPattern(part)}$`, 'iu').test(lower)));
    if (type !== undefined) {
      entityType = type;
      continue;
    }
    const roles = relationshipTypesNamedBy(lower, relationshipTypes);
    const [role] = roles;
    if (role !== undefined) {
      if (roles.length > 1 || (relationshipType !== undefined && relationshipType !== role)) return 'untestable';
      relationshipType = role;
      continue;
    }
    if (ENDS_LIKE_A_ROLE.test(lower)) return 'untestable';
    other = word;
  }
  if (other !== undefined && other === last && entityType === undefined) {
    const beside = named.some((mention) => Math.abs(mention.index - (other.index + other.text.length)) <= 3);
    if (!(pointed || beside) || named.length === 0) return undefined;
    return { of: 'connected', ...(relationshipType === undefined ? {} : { relationshipType }) };
  }
  if (entityType === undefined && relationshipType === undefined) return undefined;
  return { of: 'connected', nounAt: { start: first.index, end: last.index + last.text.length }, ...(entityType === undefined ? {} : { entityType }), ...(relationshipType === undefined ? {} : { relationshipType }) };
}

/** The value of one property of an element as the check compares it: its data class and the exact key of a number or a moment, the text of any other value. Nothing for a value that is missing, masked or not valid in its class. */
function comparedValue(evidence: Evidence, key: string, property: string): { readonly dataClass: string; readonly value: string; readonly text: string } | undefined {
  const sent = evidence.assembled.elementValues?.get(key)?.find((entry) => entry.key === property);
  const ranked = evidence.assembled.rankedValues?.get(key)?.find((entry) => entry.key === property);
  if (sent === undefined || sent.masked || ranked === undefined) return undefined;
  const value = ORDERED_CLASSES.has(ranked.dataClass) ? ranked.value : sent.text;
  return value === undefined ? undefined : { dataClass: ranked.dataClass, value, text: sent.text };
}

/** Whether a value written in a sentence is the value an element holds. */
export function writes(literal: string, held: { readonly dataClass: string; readonly value: string; readonly text: string }): boolean {
  if (held.dataClass === 'number') return decimalKey(/^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u.test(literal) ? literal.replaceAll(',', '') : literal) === held.value;
  if (TIME_CLASSES.has(held.dataClass)) return temporalKey(held.dataClass, literal) === held.value || partsOfInstant(held.text).includes(literal);
  return literal.toLowerCase() === held.text.toLowerCase();
}

const STATED_AFTER = /^\s*(?:[,:]\s*|(?:of|is)\s+)?(?:["“]([^"”]+)["”]|(\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?)?|[-+]?\d[\d,]*(?:\.\d+)?)|([\p{L}][\p{L}\p{N}_-]*))/u;

/** The value a sentence writes right after the words of a property: a literal, a quoted text, or a word that is no ordinary word of a sentence. */
function statedValue(text: string, from: number): string | undefined {
  const found = STATED_AFTER.exec(text.slice(from));
  const word = found?.[3]?.toLowerCase();
  if (word !== undefined && (STRUCTURAL_VOCABULARY.has(word) || SENTENCE_OPENERS.has(word) || PHRASE_STOP.has(word) || FILLER.has(word) || new RegExp(`^(?:${STATEMENT_WORD.source})$`, 'iu').test(word))) return undefined;
  return found?.[1] ?? found?.[2] ?? found?.[3];
}

/** Every value a sentence lists after the words of a property (`…, A, B and C`): the items up to the end of the sentence, ending at the first item that is neither one word nor a value the elements hold. */
function statedList(text: string, from: number, known: readonly string[]): string[] {
  const rest = /^\s*(?:[,:]|(?:of|is)\s)\s*([^.;!?]*(?:\.\d[^.;!?]*)*)/u.exec(text.slice(from))?.[1] ?? '';
  const out: string[] = [];
  for (const item of rest.split(/,|:|(?<![\p{L}\p{N}_-])(?:and|or)(?![\p{L}\p{N}_-])/iu)) {
    const value = item.trim().replace(/^["\u201c]|["\u201d]$/gu, '');
    if (value === '') continue;
    const held = known.some((each) => each.toLowerCase() === value.toLowerCase());
    const word = value.toLowerCase();
    // `<value> for <name>`, `<value> respectively`: an item that opens with a value an element holds, as whole words, states that value
    const opening = known.filter((each) => word.startsWith(`${each.toLowerCase()} `)).sort((a, b) => b.length - a.length)[0];
    if (!held && opening !== undefined) {
      out.push(opening);
      continue;
    }
    const first = word.split(/\s+/u)[0] ?? '';
    if (!held && (STRUCTURAL_VOCABULARY.has(first) || SENTENCE_OPENERS.has(first) || PHRASE_STOP.has(first) || FILLER.has(first))) break;
    out.push(value);
  }
  return out;
}

/** The cited elements a statement about their properties speaks of: those the sentence names, two or more of one type, or every cited element of the one type that carries the property. */
function propertySubjects(evidence: Evidence, carriers: readonly string[]): string[] | undefined {
  const typeOf = (key: string): string => evidence.assembled.elementTypes?.get(key) ?? '';
  const named = [...new Set(evidence.named.map((mention) => mention.key))];
  if (named.length >= 2 && new Set(named.map(typeOf)).size === 1) return named.every((key) => evidence.cited.includes(key)) ? named : undefined;
  let types = [...new Set(carriers.map(typeOf))];
  if (types.length > 1) types = types.filter((type) => termIn(type.replace(/^(?:entity|relationship) /u, ''), evidence.spoken));
  const [type] = types;
  // an element of the type that the sentence names and does not cite is spoken of and not shown
  if (type === undefined || types.length !== 1 || named.some((key) => typeOf(key) === type && !evidence.cited.includes(key))) return undefined;
  return evidence.cited.filter((key) => typeOf(key) === type);
}

const allEqual = (values: readonly string[]): boolean => new Set(values).size === 1;

const noneEqual = (values: readonly string[]): boolean => new Set(values).size === values.length;

/** Whether values read as a statement reads them. */
function valuesRead(reading: Reading, values: readonly string[]): boolean {
  if (values.length < 2) return false;
  if (reading === 'same' || reading === 'oneForAll') return allEqual(values);
  if (reading === 'notAllSame') return !allEqual(values);
  return noneEqual(values) && (reading !== 'twoDifferent' || values.length === 2);
}

function propertyStatementHolds(evidence: Evidence, meant: Reading, property: string, end: number): boolean {
  const reading: Reading = meant === 'oneForAll' ? 'same' : meant;
  const carriers = evidence.cited.filter((key) => evidence.assembled.rankedValues?.get(key)?.some((entry) => entry.key === property) === true);
  let subjects = propertySubjects(evidence, carriers);
  if (subjects === undefined) return false;
  const nouns = [...new Set(subjects.map((key) => (evidence.assembled.elementTypes?.get(key) ?? '').replace(/^(?:entity|relationship) /u, '')))];
  const stated = statedCount(evidence, nouns);
  const literal = statedValue(evidence.text, end);
  const held = (key: string): ReturnType<typeof comparedValue> => comparedValue(evidence, key, property);
  if (reading === 'same' && literal !== undefined && stated !== undefined) {
    // `shared by seven of them`: the elements that hold the value are the subjects, and the number is theirs
    const holders = subjects.filter((key) => {
      const value = held(key);
      return value !== undefined && writes(literal, value);
    });
    if (!evidence.named.every((mention) => !subjects?.includes(mention.key) || holders.includes(mention.key))) return false;
    subjects = holders;
  }
  const values = subjects.map(held);
  const classes = new Set(values.map((value) => value?.dataClass));
  if (values.some((value) => value === undefined) || classes.size !== 1 || !countHolds(stated, subjects.length)) return false;
  const present = values.flatMap((value) => (value === undefined ? [] : [value]));
  if (literal !== undefined && !(reading === 'same' ? present.every((value) => writes(literal, value)) : present.some((value) => writes(literal, value)))) return false;
  const known = evidence.cited.flatMap((key) => held(key) ?? []);
  if (reading !== 'same' && literal !== undefined && !statedList(evidence.text, end, known.map((value) => value.text)).every((each) => present.some((value) => writes(each, value)))) return false;
  // a value of the property that the sentence writes and no subject holds is a false statement of it
  const others = evidence.cited.flatMap((key) => held(key) ?? []);
  if (others.some((value) => value.dataClass !== 'boolean' && occursWhole(value.text, evidence.text) && !present.some((own) => own.value === value.value))) return false;
  return valuesRead(reading, present.map((value) => value.value));
}

/** Whether the moments of the subjects fall on one day, or on different ones: the date of the one moment property they carry, or of the one the sentence names, all at one offset. */
function dayStatementHolds(evidence: Evidence, reading: Reading): boolean {
  const moments = (key: string): readonly RankedProperty[] => (evidence.assembled.rankedValues?.get(key) ?? []).filter((entry) => TIME_CLASSES.has(entry.dataClass));
  const keys = [...new Set(evidence.cited.flatMap((key) => moments(key).map((entry) => entry.key)))];
  const named = propertiesNamed(evidence, evidence.text).filter((key) => keys.includes(key));
  const [property] = named.length > 0 ? named : keys;
  if (property === undefined || (named.length > 0 ? named : keys).length !== 1) return false;
  const subjects = propertySubjects(evidence, evidence.cited.filter((key) => moments(key).some((entry) => entry.key === property)));
  if (subjects === undefined || !countHolds(statedCount(evidence, []), subjects.length)) return false;
  const values = subjects.map((key) => comparedValue(evidence, key, property));
  const texts = values.flatMap((value) => (value === undefined ? [] : [value.text]));
  if (texts.length !== subjects.length || new Set(texts.map((text) => /(?:Z|[+-]\d{2}:\d{2})$/u.exec(text)?.[0] ?? '')).size !== 1) return false;
  return valuesRead(reading, texts.map((text) => text.slice(0, 10)));
}

function linkStatementHolds(evidence: Evidence, reading: Reading): boolean {
  const cited = evidence.links.filter((link) => evidence.cited.includes(link.key));
  return (reading === 'same' || reading === 'oneForAll') && cited.length >= 2 && allEqual(cited.map((link) => link.type)) && countHolds(statedCount(evidence, cited.map((link) => link.type)), cited.length);
}

/** Both sides of every relationship type the sent text holds. */
function groupsOf(links: readonly Link[]): Group[] {
  return [...new Set(links.map((link) => link.type))].flatMap((type) => ([0, 1] as const).map((near) => ({ type, links: links.filter((link) => link.type === type).map((link) => ({ key: link.key, near: link.ends[near], far: link.ends[near === 0 ? 1 : 0] })) })));
}

/** The connected entities a statement is about: those of a type, or one entity the sentence names. */
interface Connected {
  readonly reaches: (far: Identity) => boolean;
  readonly named: readonly Identity[];
}

/** A group of a statement with its subjects: the near ends of its cited links and the cited entities of a near type that are no far end of them, and the connected entities each is joined to. */
function subjectsOf(evidence: Evidence, group: Group, connected: Connected): { readonly subjects: readonly Identity[]; readonly joined: ReadonlyMap<Identity, ReadonlySet<Identity>> } {
  const cited = group.links.filter((link) => evidence.cited.includes(link.key) && connected.reaches(link.far));
  const fars = new Set(cited.map((link) => link.far));
  const nearTypes = new Set(cited.map((link) => typeOfIdentity(link.near)));
  const entities = evidence.cited.flatMap((key) => {
    const end = evidence.assembled.elementTypes?.get(key)?.startsWith('entity ') === true ? evidence.assembled.elementEnds?.get(key)?.[0] : undefined;
    return end === undefined || !nearTypes.has(end[0]) || fars.has(identityOf(end)) ? [] : [identityOf(end)];
  });
  const subjects = [...new Set([...cited.map((link) => link.near), ...entities])];
  return { subjects, joined: new Map(subjects.map((subject) => [subject, new Set(cited.filter((link) => link.near === subject).map((link) => link.far))])) };
}

/**
 * Whether the links of the groups are complete enough to say that subjects differ, or that only one entity is in common: every sent link that touches a subject is cited, no read that listed one states anything but an exact
 * count, and the sentence says it speaks of what was read or shown, or, where no read listed any of them, points at the few it speaks of.
 */
function completeFor(evidence: Evidence, groups: readonly Group[], subjects: readonly Identity[], connected: Connected): boolean {
  const touching = groups.flatMap((group) => group.links).filter((link) => subjects.includes(link.near) && connected.reaches(link.far));
  if (!touching.every((link) => evidence.cited.includes(link.key))) return false;
  const reads = [...(evidence.assembled.readElements ?? [])].filter(([, listed]) => touching.some((link) => listed.includes(link.key))).map(([read]) => read);
  if (reads.some((read) => evidence.assembled.unknownCountKeys.has(read) || !EXACT_FINDING.test(evidence.assembled.lines.get(read) ?? ''))) return false;
  // a view that states it is not all retrieved is as partial as a filtered read
  const partial = [...(evidence.assembled.readKeys ?? [])].some((key) => /^c\d+$/u.test(key) && (evidence.assembled.unknownCountKeys.has(key) || NOT_EXACT.test(evidence.assembled.lines.get(key) ?? '')));
  return LIMITED_TO_READ.test(evidence.spoken) || (reads.length === 0 && !partial && POINTED_FEW.test(flatten(evidence.spoken)));
}

/** The entities joined to every one of the sets. */
const commonTo = (sets: readonly ReadonlySet<Identity>[]): Identity[] => [...(sets[0] ?? [])].filter((entity) => sets.every((set) => set.has(entity)));

interface ConnectedStatement {
  readonly named: Evidence['named'];
  readonly reading: Reading;
  readonly aspect: Extract<Aspect, { readonly of: 'connected' }>;
  /** The clause that holds the statement word: an entity type written there, other than the one asserted, is the subjects'. */
  readonly clause: string;
  readonly only: boolean;
  /** The part of the sentence that makes the statement, from the end of the one before it to the end of its clause. */
  readonly within: Span;
  /** Whether a name of the sentence speaks of a subject: one before the statement word in its clause. */
  readonly ofSubjects: (mention: Evidence['named'][number]) => boolean;
  /** Whether the same connected entities, in the plural, are asserted of every subject. */
  readonly everyOne: boolean;
  /** Whether the connected entities themselves are what differ (`three different widgets`, `the widgets differ`). */
  readonly themselves: boolean;
}

function connectedStatementHolds(evidence: Evidence, statement: ConnectedStatement): boolean {
  const { aspect, reading } = statement;
  // an entity the sentence names, of the type asserted (or of any when the statement points to it), must be the one that is shared
  // the connected entities that differ are all the sentence names; a shared one is what is named for the statement
  const typed = (statement.themselves ? evidence.named.filter((mention) => mention.index >= statement.within.start && mention.index < statement.within.end) : statement.named).filter((mention) => aspect.entityType === undefined || mention.identity.startsWith(`${aspect.entityType}\u0000`));
  const connected: Connected = { reaches: (far) => aspect.entityType === undefined || typeOfIdentity(far) === aspect.entityType, named: [...new Set(typed.map((mention) => mention.identity))] };
  const subjectTypes = entityTypesSent(evidence).filter((type) => type !== aspect.entityType && termIn(type, statement.clause));
  const groups = groupsOf(evidence.links)
    .filter((group) => aspect.relationshipType === undefined || group.type === aspect.relationshipType)
    .map((group) => ({ group, ...subjectsOf(evidence, group, connected) }))
    .filter((each) => each.subjects.length > 0);
  if (statement.themselves) return themselvesDiffer(evidence, aspect, groups.map((each) => each.group), connected);
  const stated = statedCount(evidence, [...subjectTypes, ...(aspect.relationshipType === undefined ? [] : [aspect.relationshipType])]);
  const flat = flatten(evidence.spoken);
  const ofLinks = reading !== 'same' && /(?<![\p{L}\p{N}_-])(?:relationships?|links?)(?![\p{L}\p{N}_-])/iu.test(flat) && (stated !== undefined || /(?<![\p{L}\p{N}_-])each(?![\p{L}\p{N}_-])/iu.test(flat));
  if (ofLinks) {
    const cited = evidence.links.filter((link) => evidence.cited.includes(link.key) && (aspect.relationshipType === undefined || link.type === aspect.relationshipType));
    const fars = cited.map((link) => [link.ends[1], link.ends[0]].find((end) => connected.reaches(end)));
    return cited.length >= 2 && countHolds(stated, cited.length) && fars.every((far) => far !== undefined) && noneEqual(fars.map((far) => far ?? ''));
  }
  // of the two sides of a type, the one the statement speaks from has two or more subjects, of the type the sentence names for them when it names one, and the connected entity is none of them
  const sided = groups.filter((each) => each.subjects.length >= 2 && !each.subjects.some((subject) => connected.named.includes(subject) && aspect.entityType === undefined) && (subjectTypes.length === 0 || each.subjects.some((subject) => subjectTypes.includes(typeOfIdentity(subject)))));
  // every entity the sentence names of the subjects' type is a subject or one it is joined to; one named before the statement word, in its clause, is a subject
  const spokenOf = (each: (typeof sided)[number]): boolean => {
    const fars = new Set([...each.joined.values()].flatMap((set) => [...set]));
    const nearTypes = new Set(each.subjects.map(typeOfIdentity));
    return evidence.named.every(
      (mention) =>
        (!statement.ofSubjects(mention) || each.subjects.includes(mention.identity)) &&
        (mention.index < statement.within.start || mention.index >= statement.within.end || !nearTypes.has(typeOfIdentity(mention.identity)) || each.subjects.includes(mention.identity) || fars.has(mention.identity)),
    );
  };
  if (statement.only) return sided.every(spokenOf) && onlyOneShared(evidence, statement, sided, connected);
  if (reading === 'same' && statement.everyOne) {
    return sided.some((each) => {
      const sets = each.subjects.map((subject) => each.joined.get(subject) ?? new Set<Identity>());
      const [first] = sets;
      return spokenOf(each) && first !== undefined && first.size > 0 && sets.every((set) => set.size === first.size && [...set].every((entity) => first.has(entity))) && countHolds(stated, each.subjects.length) && completeFor(evidence, [each.group], each.subjects, connected);
    });
  }
  if (reading === 'oneForAll') {
    // a denied difference: every subject is joined to one and the same entity, by every link of the type that was sent for it
    return sided.some((each) => {
      const sets = each.subjects.map((subject) => each.joined.get(subject) ?? new Set<Identity>());
      const only = new Set(sets.flatMap((set) => [...set]));
      const every = each.group.links.filter((link) => each.subjects.includes(link.near) && connected.reaches(link.far)).every((link) => evidence.cited.includes(link.key));
      return spokenOf(each) && only.size === 1 && sets.every((set) => set.size === 1) && every && countHolds(stated, each.subjects.length) && connected.named.filter((named) => !each.subjects.includes(named)).every((named) => only.has(named));
    });
  }
  if (reading === 'same') {
    return sided.some((each) => {
      if (!spokenOf(each)) return false;
      const sets = each.subjects.map((subject) => each.joined.get(subject) ?? new Set<Identity>());
      const common = commonTo(sets);
      return common.length > 0 && connected.named.filter((named) => !each.subjects.includes(named)).every((named) => common.includes(named)) && countHolds(stated, each.subjects.length);
    });
  }
  if (sided.length === 0) return false;
  return sided.every((each) => {
    const sets = each.subjects.map((subject) => [...(each.joined.get(subject) ?? [])]);
    const all = sets.flat();
    const apart = reading === 'notAllSame' ? commonTo(sets.map((set) => new Set(set))).length === 0 : noneEqual(all);
    return spokenOf(each) && sets.every((set) => set.length > 0) && apart && (reading !== 'twoDifferent' || each.subjects.length === 2) && countHolds(stated, each.subjects.length) && completeFor(evidence, [each.group], each.subjects, connected);
  });
}

/** `three different widgets`: the cited links of one side reach, or with none the sentence cites, as many distinct entities as it states or names, and two or more. */
function themselvesDiffer(evidence: Evidence, aspect: Extract<Aspect, { readonly of: 'connected' }>, groups: readonly Group[], connected: Connected): boolean {
  const said = new RegExp(`${WB}${NUMBER_SAID}(?![\\p{L}\\p{N}_])`, 'iu').exec(flatten(evidence.spoken))?.[1];
  const wanted = said === undefined ? (connected.named.length >= 2 ? connected.named.length : undefined) : Number(/^\d+$/u.test(said) ? said : numberWordValue(said));
  const holds = (count: number): boolean => count >= 2 && (wanted === undefined || count === wanted);
  const reached = (group: Group): Set<Identity> => new Set(group.links.filter((link) => evidence.cited.includes(link.key) && connected.reaches(link.far)).map((link) => link.far));
  if (groups.every((group) => reached(group).size === 0)) {
    // with no cited relationship that reaches them, the sentence cites the entities themselves
    if (aspect.entityType === undefined) return false;
    const entities = evidence.cited.filter((key) => evidence.assembled.elementTypes?.get(key) === `entity ${aspect.entityType}`);
    return holds(new Set(entities.map((key) => identityOf(evidence.assembled.elementEnds?.get(key)?.[0] ?? ['', key]))).size);
  }
  return groups.some((group) => {
    const fars = reached(group);
    return connected.named.every((named) => fars.has(named) || group.links.some((link) => link.near === named)) && holds(fars.size);
  });
}

/** `the only shared …`: exactly one connected entity is joined to two or more subjects over every group that touches them, each complete, and it is the one named, or of the role named. */
function onlyOneShared(evidence: Evidence, statement: ConnectedStatement, sided: readonly (ReturnType<typeof subjectsOf> & { readonly group: Group })[], connected: Connected): boolean {
  const subjects = [...new Set(sided.flatMap((each) => each.subjects))];
  const every = groupsOf(evidence.links).filter((group) => statement.aspect.relationshipType === undefined || group.type === statement.aspect.relationshipType);
  const touching = every.filter((group) => group.links.some((link) => subjects.includes(link.near) && connected.reaches(link.far) && !subjects.includes(link.far)));
  if (touching.length === 0 || !completeFor(evidence, touching, subjects, connected)) return false;
  const joined = new Map<Identity, Set<Identity>>();
  for (const link of touching.flatMap((group) => group.links)) {
    if (!subjects.includes(link.near) || !connected.reaches(link.far)) continue;
    joined.set(link.far, (joined.get(link.far) ?? new Set()).add(link.near));
  }
  const shared = [...joined].filter(([, near]) => near.size >= 2);
  const [only] = shared;
  if (only === undefined || shared.length !== 1 || !connected.named.every((named) => named === only[0])) return false;
  // `the only shared widget is the sender`: the role said of it is one it is shared through
  const said = /(?<![\p{L}\p{N}_-])is\s+(?:the\s+)?([\p{L}\p{N}_]+)/iu.exec(evidence.spoken.slice(evidence.spoken.search(/(?<![\p{L}\p{N}_-])only(?![\p{L}\p{N}_-])/iu)))?.[1]?.toLowerCase();
  if (said === undefined || FILLER.has(said)) return true;
  const roles = relationshipTypesNamedBy(said, [...new Set(evidence.links.map((link) => link.type))]);
  if (roles.length === 0) return !ENDS_LIKE_A_ROLE.test(said);
  return touching.some((group) => roles.includes(group.type) && group.links.some((link) => link.far === only[0] && subjects.includes(link.near)));
}

/** Whether a statement word that is part of a property's own name (`is not shared`) agrees with the true or false value of the one cited element that carries it. Undefined when it is no such name. */
function ownNameHolds(evidence: Evidence, statement: Span & { readonly word: string }): boolean | undefined {
  const after = evidence.spoken.slice(statement.end);
  if (!/^\s*(?:$|[.,;:]|(?:and|or|but)(?![\p{L}\p{N}_-]))/iu.test(after)) return undefined;
  const carriers = evidence.cited.flatMap((key) => (evidence.assembled.elementValues?.get(key) ?? []).filter((entry) => subwordsOf(entry.key).includes(statement.word)).map((entry) => entry));
  const [only] = carriers;
  if (only === undefined) return undefined;
  if (carriers.length !== 1 || only.masked || (only.text !== 'true' && only.text !== 'false')) return false;
  const negated = /(?:(?<![\p{L}\p{N}_-])(?:not|never|nor)|n['’]t)\s+(?:[\p{L}]+\s+)?$/iu.test(evidence.spoken.slice(0, statement.start));
  return negated === (only.text === 'false');
}

/** Whether the words statement nothing of the elements: a sentence that cites none and restates a meaning or a read, or words that point back to the one cited element of a type. */
function statementsNothing(evidence: Evidence, statement: Span & { readonly word: string }): boolean | undefined {
  const { sentence, assembled, spoken, text } = evidence;
  if (evidence.cited.length === 0) {
    if (sentence.cites.every((cite) => assembled.descriptionKeys?.has(cite) === true)) return true;
    const lines = sentence.cites.filter((cite) => assembled.readKeys?.has(cite) === true).map((cite) => flatten(assembled.lines.get(cite) ?? '').replaceAll('-', ' '));
    const [next] = wordsAt(text.replaceAll('-', ' '), { start: statement.end, end: text.length });
    if (next === undefined || lines.length === 0) return false;
    return /^(?:read|reads|result|results)$/iu.test(next.text) || lines.some((line) => line.includes(`${statement.word} ${next.text.toLowerCase()}`));
  }
  if (!/^\s*(?:the|that)\s+$/iu.test(spoken.slice(0, statement.start)) || statement.word !== 'same') return undefined;
  const following = spoken.slice(statement.end).trimStart();
  const types = [...new Set(evidence.cited.map((key) => assembled.elementTypes?.get(key) ?? ''))].filter((type) => typeWordLength(following, elementTypeName(type)) !== undefined);
  const [type] = types;
  if (type === undefined) return undefined;
  if (!type.startsWith('entity ')) return evidence.cited.filter((key) => assembled.elementTypes?.get(key) === type).length === 1 ? true : undefined;
  // one entity of the type among the cited elements and the ends of the cited relationships together: a second one reached by a link leaves it open which is meant
  const held = new Set(evidence.cited.flatMap((key) => (assembled.elementEnds?.get(key) ?? []).filter(([ofType]) => `entity ${ofType}` === type).map(identityOf)));
  return held.size === 1 ? true : undefined;
}

/** The aspect a statement word names before it: in its own clause, or in the nearest clause before it that names one. */
function earlierAspect(evidence: Evidence, span: Span, before: readonly Word[], named: Evidence['named'], pointed: (phrase: readonly Word[]) => boolean): Aspect | 'untestable' | undefined {
  const nouns = (words: readonly Word[]): Word[] => words.filter((each) => !PHRASE_STOP.has(each.text.toLowerCase()) || /^(?:of|that)$/iu.test(each.text)).slice(-6);
  let words = before;
  let from = span.start;
  for (let back = 0; ; back += 1) {
    const phrase = nouns(words);
    const aspect = aspectOf(evidence, phrase, pointed(phrase), named);
    if (aspect !== undefined || from === 0 || back === MOST_CLAUSES_BACK) return aspect;
    const earlier = clauseSpanAt(evidence.spoken, from - 1);
    words = wordsAt(evidence.spoken, { start: earlier.start, end: from });
    from = earlier.start;
  }
}

/** Whether the last word of a noun phrase is a plural: of the entity type asserted, never its own name (which may end in an s), or of a word made as a role word is. */
function isPlural(noun: string, entityType: string | undefined): boolean {
  if (entityType === undefined) return /(?:er|or|ee)s$/u.test(noun);
  const own = flatten(entityType).trim().split(' ').at(-1) ?? '';
  return noun !== own && new RegExp(`^${termPattern(own)}$`, 'iu').test(noun);
}

/** Words that may stand before `are different` or `differ` when the connected entities alone are the subject, beside their type and role words. */
const BARE_SUBJECT: ReadonlySet<string> = new Set([...FILLER, 'are', 'is', 'and', 'each', 'others', 'which', 'they', 'among', 'their']);

/** Whether the connected entities themselves are the subject of the statement (`these three <entities> are different`, `which are different <entities>`), and not what the subjects have (`the <entities> of A and B differ`). */
function entitiesAreSubject(evidence: Evidence, span: Span, statement: Span, entityType: string, predicative: boolean): boolean {
  const said = /(?<![\p{L}\p{N}_-])(?:are|is)\s+(?:[\p{L}\p{N}_-]+\s+)?$/iu.test(evidence.spoken.slice(span.start, statement.start));
  if (!said && !(predicative && /^\s*(?:$|[.,;:]|from(?![\p{L}\p{N}_-]))/iu.test(evidence.spoken.slice(statement.end)))) return false;
  if (evidence.named.some((mention) => mention.index >= span.start && mention.index < statement.start)) return false;
  const types = [...new Set(evidence.links.map((link) => link.type))];
  const before = evidence.spoken.slice(span.start, statement.start).replace(new RegExp(LIMITED_TO_READ.source, 'giu'), ' ').replace(/(?<![\p{L}\p{N}_-])in the sample(?![\p{L}\p{N}_-])/giu, ' ');
  return [...before.matchAll(PHRASE_WORD)].every(([found]) => {
    const word = found.toLowerCase();
    return BARE_SUBJECT.has(word) || new RegExp(`^${termPattern(flatten(entityType).trim())}$`, 'iu').test(word) || relationshipTypesNamedBy(word, types).length > 0;
  });
}

/** The items of a list that follows `differ in`: split at commas, `and` and `or` outside parentheses, up to the end of the sentence, each with the examples written in parentheses after it. */
function listedItems(text: string, from: number): { readonly raw: string; readonly words: string; readonly examples: readonly string[] }[] {
  const items: { raw: string; words: string; examples: string[] }[] = [];
  const segment = /^(?:[^.;!?(]|\([^)]*\)|\.(?=\d))*/u.exec(text.slice(from))?.[0] ?? '';
  const turn = /(?<![\p{L}\p{N}_-])(?:but|while|whereas|so|yet|although)(?![\p{L}\p{N}_-])(?![^(]*\))/iu.exec(segment);
  for (const piece of segment.slice(0, turn?.index ?? segment.length).split(/(?:,|(?<![\p{L}\p{N}_-])(?:and|or|as\s+well\s+as)(?![\p{L}\p{N}_-]))(?![^()]*\))/iu)) {
    const examples = [...piece.matchAll(/\(([^)]*)\)/gu)].flatMap((found) => (found[1] ?? '').replace(/^\s*(?:for example|for instance|e\.g\.|such as|including)[\s,:]*/iu, '').split(/(?<!\d),|,(?!\d{3}(?!\d))|(?<![\p{L}\p{N}_-])(?:and|or)(?![\p{L}\p{N}_-])/iu)).map((example) => example.trim().replace(/^["\u201c]|["\u201d]$/gu, '')).filter((example) => example !== '' && !/^etc/iu.test(example));
    const words = piece.replace(/\([^)]*\)/gu, ' ').trim().replace(/^(?:(?:in|their|its|the|also|each|one|all)\s+)+/iu, '');
    if (words !== '') items.push({ raw: piece.trim(), words, examples });
  }
  return items;
}

/** The words that open another assertion after a list: a subject, or a verb of having or being or of comparison, which is judged by itself. */
const OPENS_ANOTHER: ReadonlySet<string> = new Set(['both', 'they', 'it', 'these', 'those', 'none', 'then', 'is', 'are', 'was', 'were', 'has', 'have', 'had', 'use', 'uses', 'used', 'share', 'shares', 'shared', 'differ', 'differs', 'vary', 'varies', 'come', 'comes', 'came', 'show', 'shows', 'include', 'includes']);

/** An item that goes on about the statement after a list, and names no further property: a phrase that limits it to what was read, or one that opens with a relative or prepositional word other than `in`, or with a figure. */
const GOES_ON = /^(?:(?:as|at|which|that|where|when|with|by|from|to|for|according|per)(?![\p{L}\p{N}_-])|\d)/iu;

const afterTheList = (raw: string): boolean => GOES_ON.test(raw) || new RegExp(`^(?:${LIMITED_TO_READ.source})`, 'iu').test(raw) || /^among\s+those\s+read/iu.test(raw);

/**
 * `differ in A, B and C`: each property named is a statement of its own, that the subjects do not all hold the same value of it (no two the same with `each`). An example in parentheses that a subject holds stands; one that only an
 * element not cited holds is passed over; one no element holds is false. Undefined when what follows `in` names no property, which is judged as any other statement.
 */
function differsInHolds(evidence: Evidence, statementEnd: number, reading: Reading): boolean | undefined {
  const lead = /^\s+in(?![\p{L}\p{N}_-])/iu.exec(evidence.spoken.slice(statementEnd));
  if (lead === null) return undefined;
  const from = statementEnd + lead[0].length;
  const items = listedItems(evidence.text.slice(0, from + LONGEST_LIST + 1), from);
  const named = items.map((item) => propertiesNamed(evidence, item.words));
  if ((named[0]?.length ?? 0) === 0) return undefined;
  if (items.length > MOST_LISTED || (evidence.text.length - from > LONGEST_LIST && items.length > 1)) return false;
  const ends = items.findIndex((item, index) => index > 0 && ((named[index]?.length === 0 && afterTheList(item.raw)) || OPENS_ANOTHER.has(item.words.split(/\s+/u)[0]?.toLowerCase() ?? '')));
  return items.slice(0, ends < 0 ? items.length : ends).every((item, index) => {
    const [property, other] = named[index] ?? [];
    if (property === undefined || other !== undefined) return false;
    const subjects = propertySubjects(evidence, evidence.cited.filter((key) => evidence.assembled.rankedValues?.get(key)?.some((entry) => entry.key === property) === true));
    if (subjects === undefined || !countHolds(statedCount(evidence, []), subjects.length)) return false;
    const values = subjects.map((key) => comparedValue(evidence, key, property));
    const present = values.flatMap((value) => (value === undefined ? [] : [value]));
    if (present.length !== subjects.length || new Set(present.map((value) => value.dataClass)).size !== 1 || !valuesRead(reading, present.map((value) => value.value))) return false;
    const sent = [...(evidence.assembled.elementTypes?.keys() ?? [])].flatMap((key) => comparedValue(evidence, key, property) ?? []);
    return item.examples.every((example) => sent.some((value) => writes(example, value)));
  });
}

/**
 * A sentence that says elements differ, are the same or share something is kept only when the cited elements show it: equal or unequal values of a property they carry, the day of their moments, the type of their links, or the
 * entities they are joined to by the cited relationships. A statement the check cannot test is not verified. Property, type and relationship names are the mapping's; nothing here is a word of a domain.
 */
export function comparisonStatementsHold(sentence: Sentence, assembled: CheckedText): boolean {
  if (sentence.text.normalize('NFC').search(new RegExp(STATEMENT_WORD.source, 'iu')) < 0) return true;
  const evidence = evidenceOf(sentence, assembled);
  const statements = [...evidence.spoken.matchAll(STATEMENT_WORD)];
  if (statements.length > MOST_STATEMENTS) return false;
  return statements.every((found) => {
    const word = found[0].toLowerCase();
    const statement = { start: found.index, end: found.index + found[0].length, word };
    const span = clauseSpanAt(evidence.spoken, found.index);
    const clause = evidence.spoken.slice(span.start, span.end);
    if (saysItCannotBeTold(clause, found.index - span.start, evidence.text.slice(span.start, span.end))) return true;
    const nothing = statementsNothing(evidence, statement);
    if (nothing !== undefined) return nothing;
    const stops = [...evidence.spoken.slice(0, statement.start).matchAll(/[.;!?](?!\d)/gu)];
    const within = { start: stops.at(-1)?.index ?? 0, end: span.end };
    const ownName = ownNameHolds(evidence, statement);
    if (ownName !== undefined) return ownName;
    const kind = kindOfStatement(word);
    if (kind === 'differ' && /^(?:differ|var)/u.test(word)) {
      const each = /(?<![\p{L}\p{N}_-])(?:each|one another)(?![\p{L}\p{N}_-])/iu.test(evidence.spoken);
      // `differ in` says that not all hold one value of each property (no two with `each`); denied, that all hold one; any other negation is not read
      const meant: Reading | undefined = NEGATION.test(clause) ? readingOf(kind, word, clause, evidence.spoken) : each ? 'allDifferent' : 'notAllSame';
      const listed = meant === undefined ? undefined : differsInHolds(evidence, statement.end, meant);
      if (listed !== undefined) return listed;
    }
    const before = wordsAt(evidence.spoken, { start: span.start, end: statement.start });
    const only = kind !== 'differ' && /(?<![\p{L}\p{N}_-])only(?![\p{L}\p{N}_-])/iu.test(evidence.spoken.slice(span.start, statement.start));
    const reading = readingOf(kind, word, clause, evidence.spoken);
    if (reading === undefined) return false;
    // the noun phrase the statement word governs, or, when it governs none, the one before it in its clause or in the sentence
    const common = word === 'in common' || word === 'common to';
    const after = common ? [] : phraseAfter(evidence.spoken, statement.end, span.end, word);
    const pointed = (phrase: readonly Word[]): boolean => /(?<![\p{L}\p{N}_-])(?:that|this|the one)(?![\p{L}\p{N}_-])/iu.test(phrase.map((each) => each.text).join(' '));
    // a name before the statement word in its clause is a subject's, unless the clause says it is the shared one (`<name> is the shared …`)
    const ofSubjects = (mention: Evidence['named'][number]): boolean =>
      !common && mention.index >= span.start && mention.end <= statement.start && !/^\s*(?:is|was)\s+(?:(?:the|a|an|that|their|one)\s+)*(?:only\s+)?$/iu.test(evidence.text.slice(mention.end, statement.start));
    const named = namedFor(evidence, span, ofSubjects);
    // the statement word governs the name of an entity: that entity is the connected one (`share <name>`, `<name> is common to`, `have <name> in common`)
    const saidOf = (mention: Evidence['named'][number], between: RegExp): boolean => mention.index >= span.start && mention.end <= statement.start && between.test(evidence.text.slice(mention.end, statement.start));
    const governed = evidence.named.filter(
      (mention) =>
        (common && saidOf(mention, /^\s*(?:(?:is|are)\s+)?$/iu)) ||
        // `<name> is shared by …`, `<name> is the same for …`
        (/^shared$/u.test(word) && saidOf(mention, /^\s*(?:is|was)\s+(?:the\s+)?$/iu) && /^\s*(?:by|among|between)(?![\p{L}\p{N}_-])/iu.test(evidence.spoken.slice(statement.end))) ||
        (word === 'same' && saidOf(mention, /^\s*(?:is|was)\s+the\s+$/iu) && /^\s*for(?![\p{L}\p{N}_-])/iu.test(evidence.spoken.slice(statement.end))) ||
        (!common && kind !== 'differ' && mention.index >= statement.end && /^\s*(?:(?:the|that|this)\s+)?$/iu.test(evidence.text.slice(statement.end, mention.index))),
    );
    if (governed.length > 0) return connectedStatementHolds(evidence, { named: governed, reading, aspect: { of: 'connected' }, clause, only, themselves: false, everyOne: false, ofSubjects: (mention) => !governed.includes(mention) && ofSubjects(mention), within });
    let aspect = aspectOf(evidence, after, pointed(after), named);
    let predicative = false;
    if (aspect === undefined) {
      aspect = earlierAspect(evidence, span, before, named, pointed);
      predicative = true;
    }
    if (aspect === undefined || aspect === 'untestable') return false;
    if (aspect.of === 'property') return propertyStatementHolds(evidence, reading, aspect.key, aspect.end);
    if (aspect.of === 'day') return dayStatementHolds(evidence, reading);
    if (aspect.of === 'link') return linkStatementHolds(evidence, reading);
    const numberBefore = new RegExp(`${WB}${NUMBER_SAID}\\s+$`, 'iu').test(evidence.spoken.slice(0, statement.start));
    const themselves = kind === 'differ' && aspect.entityType !== undefined && reading === 'allDifferent' && (numberBefore || entitiesAreSubject(evidence, span, statement, aspect.entityType, predicative));
    // `the same <entities>`, in the plural, says it of every subject
    const noun = aspect.nounAt === undefined ? '' : evidence.spoken.slice(aspect.nounAt.start, aspect.nounAt.end);
    const everyOne = /^(?:same|identical|alike)$/u.test(word) && isPlural(noun.split(/\s+/u).at(-1)?.toLowerCase() ?? '', aspect.entityType);
    return connectedStatementHolds(evidence, { named, reading, aspect, clause, only, themselves, everyOne, ofSubjects, within });
  });
}
