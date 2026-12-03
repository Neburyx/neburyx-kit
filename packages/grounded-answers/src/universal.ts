import { words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { KIND_FORMS, NEGATION, READ_NOUN, citedElements, clauseAt, clausesOf, flatten, statedOfKind, termIn, termPattern, typesSent, withoutQuoted } from './absence.ts';
import { writes } from './differ-same-share.ts';

const QUANTIFIER_BEFORE = /(?<![\p{L}\p{N}_-])(?:all|every|each|none)(?:\s+of)?(?:\s+(?:the|these|those))?\s+(?:\S+\s+)?(?:(?:,\s*(?:(?:and|or)\s+)?|(?:and|or)\s+)(?:the\s+)?(?:\S+\s+)?)*$/iu;

/** `only <type>` before a place or a verb of showing (`only widgets are shown`, `the only widget in view`) says what the elements of a type are; `only` that a relation restricts (`sent only to`, `the only widget linked to it`) is relative and says nothing of the whole type. */
const ONLY_BEFORE = /(?<![\p{L}\p{N}_-])only\s+(?:\S+\s+)?$/iu;

const ONLY_PLACE_AFTER = /^\s+(?:\S+\s+){0,2}?(?:shown|in view|on screen|in the view|on the screen|listed|read|returned|here|present|visible|available|given|held|loaded)(?![\p{L}\p{N}_-])/iu;

/** `the only <type>` says there is one: it is checked against the set as `all` is, and the set must hold one element. */
const ONLY_ONE_BEFORE = /(?<![\p{L}\p{N}_-])the\s+only\s+(?:\S+\s+)?$/iu;

const DEFINITE_BEFORE = /(?<![\p{L}\p{N}_-])the\s+(?:\S+\s+)?$/iu;

/** A quantifier that stands right after the noun it speaks of (`transactions are each shown`, `transactions all carry`, `transactions in view, all with …`): what follows the noun is a place, a verb of being or having, and the quantifier, nothing else. */
const FLOATING_AFTER = /^(?:\s+(?:in view|on screen|in the view|on the screen))?(?:\s+(?:are|were|is|have|has|had|share|shares|carry|carries|hold|holds|show|shows))?(?:\s*,)?\s+(?:all|each)(?![\p{L}\p{N}_-])/iu;

const CARDINAL = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)(?:-\\S+)?';

/** The noun opens the sentence, as its subject: before it only a place and `the`, and one more word that is no number, article or determiner of a part of the set. */
const SUBJECT_BEFORE = new RegExp(`^\\s*(?:(?:in view|on screen|in the view|on the screen|here)\\s*,?\\s*)?(?:the\\s+)?(?:(?!(?:\\d|${CARDINAL}|a|an|several|some|many|few|both|these|those|no|other|another|most|half)(?![\\p{L}\\p{N}_-]))\\S+\\s+)?$`, 'iu');

const PLACE_AFTER = /^\s+(?:\S+\s+){0,1}?(?:on screen|in view|on the screen|in the view)(?![\p{L}\p{N}_-])/iu;

/** A negation directly before `all`, `every` or `each`, or before a verb of holding or covering that leads to it, with only the noun phrase of the set after (a determiner, a possessive, two words at most): the sentence denies that something is so of the whole set. A word that opens another assertion, or another quantifier, ends it. */
const DENIED_ALL = /(?:(?<![\p{L}\p{N}_-])(?:not|never)|n['\u2019]t)\s+(?:(?:necessarily|yet)\s+)?(?:(?:hold|holds|apply|applies|cover|covers|speak|speaks|extend|extends|stand|stands|list|lists|show|shows|include|includes|describe|describes)\s+(?:(?:for|to|over|about|across|of)\s+)?)?(?:all|every|each)(?:\s+one)?(?:\s+of)?(?:\s+(?:the|these|those|its|their))?(?:\s+[\p{L}\p{N}_-]+['\u2019]s)?(?:\s+(?!(?:as|because|since|while|though|whereas|yet|then|and|or|but|so|all|every|each|is|are|was|were|of)(?![\p{L}]))[\p{L}_-]+){0,2}?\s*$/iu;

/**
 * A sentence that says all, each or every of a type, or the elements of a type on screen, cites every element of that type that it speaks of, like a count: it speaks of a set, and a part of the set does not back it. Every quantified group
 * of the sentence is checked, nested ones and groups joined by a conjunction too. The set is the elements the cited reads listed, for a sentence that describes a read, the elements of the view for one that says on screen, and every element
 * sent otherwise.
 */
export function universalHolds(sentence: Sentence, assembled: CheckedText): boolean {
  const types = assembled.elementTypes;
  if (types === undefined) return true;
  const text = flatten(withoutQuoted(sentence.text));
  const cited = new Set(citedElements(sentence, assembled));
  const reads = sentence.cites.filter((cite) => assembled.readKeys?.has(cite) === true && assembled.readElements?.has(cite) === true);
  const spoken: string[] = [];
  const forms: { readonly word: string; readonly of: (type: string) => boolean }[] = [
    ...typesSent(assembled).map(({ type, word }) => ({ word, of: (held: string) => held === type })),
    ...KIND_FORMS.map(([kind]) => ({ word: kind, of: (held: string) => kind === 'element' || (kind === 'relationship') === held.startsWith('relationship ') })),
  ];
  for (const { word, of } of forms) {
    for (const found of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_-])${termPattern(word)}(?![\\p{L}\\p{N}_-])`, 'giu'))) {
      const before = text.slice(0, found.index);
      const after = text.slice(found.index + found[0].length);
      const subject = SUBJECT_BEFORE.test(before);
      const onScreen = DEFINITE_BEFORE.test(before) && PLACE_AFTER.test(after);
      const inRead = !onScreen && READ_DESCRIPTION.test(clauseAt(text, found.index));
      // a denial that something holds for all is a limit it states, and statements nothing of the whole set
      if (DENIED_ALL.test(before)) continue;
      // `the only shared widget` is a statement of what is in common, which the check of comparison statements judges
      if (/(?<![\p{L}\p{N}_-])only\s+(?:shared|common)\s+$/iu.test(before)) continue;
      if (!QUANTIFIER_BEFORE.test(before) && !(ONLY_BEFORE.test(before) && ONLY_PLACE_AFTER.test(after)) && !onScreen && !(subject && FLOATING_AFTER.test(after))) continue;
      const population = [...types].filter(([key, held]) => of(held) && assembled.readKeys?.has(key) !== true && assembled.descriptionKeys?.has(key) !== true && (!inRead || reads.length === 0 || reads.some((cite) => assembled.readElements?.get(cite)?.includes(key) === true)) && (!onScreen || /^[ne]\d+$/u.test(key)));
      if (population.some(([key]) => !cited.has(key))) return false;
      if (ONLY_ONE_BEFORE.test(before) && found[0] === word && population.length > 1) return false;
      spoken.push(...population.map(([key]) => key));
    }
  }
  return spoken.every((key) => valuesStatedHold(sentence, assembled, key));
}

/**
 * A sentence that says a property has a value (`paymentFormat "Cash"`: the key as the line writes it, then the value) of all of a set says it of each element it cites: the line of each must hold that value for that key.
 * The keys are those of the elements the lines were written from, never a word of the check.
 */
function valuesStatedHold(sentence: Sentence, assembled: CheckedText, key: string): boolean {
  const line = assembled.lines.get(key) ?? '';
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  for (const property of assembled.propertyKeys?.get(key) ?? []) {
    // a value is stated when it is quoted, follows a colon or an equals sign, or is a bare number; any other word after the key is no value
    const stated = new RegExp(`(?<![\\p{L}\\p{N}_-])${escape(property)}(?![\\p{L}\\p{N}_-])(?:\\s*[:=]\\s*(?:["“]([^"”]+)["”]|([\\p{L}\\p{N}_.-]*[\\p{L}\\p{N}]))|\\s+["“]([^"”]+)["”]|\\s+(-?\\d[\\d.,]*\\d|-?\\d))`, 'gu');
    for (const found of sentence.text.matchAll(stated)) {
      const value = found[1] ?? found[2] ?? found[3] ?? found[4] ?? '';
      if (value === '') continue;
      const held = [JSON.stringify(value), value].some((text) => new RegExp(`(?<![\\p{L}\\p{N}_-])${escape(property)}: ${escape(text)}(?![\\p{L}\\p{N}_.-])`, 'u').test(line));
      if (!held) return false;
    }
  }
  return true;
}

/** What a negation covers in a clause: up to the end of it, or up to a new assertion that a conjunction brings (`without titles and contains sent links`). */
const NEGATED_SPAN = new RegExp(`(?:${NEGATION.source})[^]*?(?=(?<![\\p{L}\\p{N}_-])and\\s+(?:also\\s+)?(?:(?:it|they|(?:the|this|that)\\s+(?:read|reads|result|results))\\s+(?:also\\s+)?)?(?:lists?|contains?|holds?|shows?|returned|returns?|found|finds?|has|have|includes?|names?)(?![\\p{L}\\p{N}_-])|$)`, 'giu');


const READ_DESCRIPTION = /(?<![\p{L}\p{N}_-])(?:the|this|that)\s+(?:read|reads|result|results)(?:\s+\S+){0,2}?\s+(?:lists?|listed|returned|returns?|found|finds?|holds?|shows?|contains?)(?![\p{L}\p{N}_-])/iu;

/**
 * A sentence that describes what a read returned (it says the read lists, returned or found something) cites the line of that read, and names, in what it asserts, only what that read holds: the types of the elements the read listed, the
 * keys of their properties and their kinds. A word of a type, a property or a kind that the read does not hold is described beyond its line. A clause that says the read lacks something is a negative statement and asks for no positive evidence;
 * a kind that the read's line says it did not list is refused.
 */
export function readDescribedHolds(sentence: Sentence, assembled: CheckedText): boolean {
  const types = assembled.elementTypes;
  const text = withoutQuoted(sentence.text);
  if (types === undefined || !READ_DESCRIPTION.test(flatten(text))) return true;
  const reads = sentence.cites.filter((cite) => assembled.readKeys?.has(cite) === true && /^s\d+$/u.test(cite));
  if (reads.length === 0) return false;
  const members = reads.flatMap((cite) => assembled.readElements?.get(cite) ?? []);
  const backing = [
    ...reads.map((cite) => assembled.lines.get(cite) ?? ''),
    ...members.flatMap((key) => [types.get(key) ?? '', ...(assembled.propertyKeys?.get(key) ?? [])]),
  ].join('\n');
  const asserted = clausesOf(text).map((clause) => clause.replace(NEGATED_SPAN, ' ')).join(' . ');
  const candidates = [...typesSent(assembled).map(({ word }) => word), ...[...(assembled.propertyKeys?.values() ?? [])].flat()];
  if (candidates.some((term) => termIn(term, asserted) && !termIn(term, backing))) return false;
  for (const [kind, forms] of KIND_FORMS) {
    if (kind === 'element' || !new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${forms.source})(?![\\p{L}\\p{N}_-])`, 'iu').test(asserted)) continue;
    const listed = members.some((key) => (types.get(key)?.startsWith('relationship ') === true) === (kind === 'relationship'));
    if (!listed || reads.some((cite) => statedOfKind(assembled.lines.get(cite) ?? '', forms, kind) === 0)) return false;
  }
  return true;
}
