import { titleAndIdOf, typeNameOf, words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';

/**
 * The words of the verdict check: a sentence that states or implies guilt, fraud, an offence, suspicion, intent or a conclusion (a conclusion that is denied, as in "no conclusion can be drawn", is no verdict). Whole words and their endings, case-insensitive; a word that only holds a stem
 * inside is not matched, and the phrase may be split by any whitespace.
 */
/** @public Exported so a test can hold the packs' descriptions to the same words. */
export const VERDICT = /\b(?:guilt\w*|fraud\w*|launder\w*|crim\w*|offen[cs]e\w*|offender\w*|suspect\w*|suspic\w*|intent\w*|deliberate\w*|illegal\w*|unlawful\w*|convict\w*|culprit\w*|perpetrator\w*|proves?|proof|responsible\s+for)\b/i;

/** The word of a conclusion, which a sentence may use to say that none can be drawn: it is a verdict unless a negation stands within the three words before it. */
const CONCLUSION = /\b(?:conclud\w*|conclusion\w*)\b/giu;

const NEGATIONS = new Set(['no', 'not', 'cannot', 'nothing', 'without', 'never']);

const WORD = /[\p{L}\p{N}'’]+/gu;

/** Whether a negation stands within the three words before the position; `not` followed by `only` is no negation, and neither is anything outside those three words. */
function negatedBefore(text: string, position: number): boolean {
  const words = (text.slice(0, position).toLowerCase().match(WORD) ?? []).slice(-3);
  return words.some((word, index) => (NEGATIONS.has(word) || /n['’]t$/u.test(word)) && !(word === 'not' && words[index + 1] === 'only'));
}

/** Whether the text uses a word of a conclusion without a negation before it: only the words of the conclusion are excused by a negation, every other word of the verdict list stays one. */
function statesConclusion(text: string): boolean {
  return [...text.matchAll(CONCLUSION)].some((found) => !negatedBefore(text, found.index));
}

/**
 * Whether the operator's description of a type holds a word of the verdict list (or a conclusion that is not denied), the name of the type itself excepted: such a description is not shown, and the type gets the fixed sentence of a type with no description.
 */
export function descriptionHoldsVerdict(description: string, ownNames: readonly string[]): boolean {
  const left = [...ownNames].sort((a, b) => b.length - a.length).reduce((text, name) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}_-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'giu'), ' '), description);
  const hit = VERDICT.test(left);
  return hit || statesConclusion(left);
}

/**
 * Whether a sentence states a verdict. The title and the id of an element the sentence cites are what the text sent says that element is called, so a word of the verdict list inside them (a business called
 * "Crimson Trading") is a name and not a verdict; the same word anywhere else in the sentence still is one. A title is taken out only as a whole (not as part of a longer word), longest first. The limit: an
 * element whose title or id is itself only a word of the list, cited by the sentence, hides that word wherever the sentence says it; the title comes from the source, and the sentence has to cite the element.
 */
export function holdsVerdict(sentence: Sentence, assembled: CheckedText): boolean {
  const names = sentence.cites.flatMap((cite) => [...titleAndIdOf(assembled.lines.get(cite) ?? ''), ...typeNameOf(assembled.lines.get(cite) ?? '')]).sort((left, right) => right.length - left.length);
  const left = names.reduce((text, name) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}_-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'giu'), ' '), sentence.text);
  return VERDICT.test(left) || statesConclusion(left);
}
