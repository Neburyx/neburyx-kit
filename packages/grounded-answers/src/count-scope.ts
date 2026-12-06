import { COUNT_SCOPES } from '@neburyx-kit/contracts';
import { ABSENT_CLAUSE, DENIES, escapeRegex, withoutBounds, withoutQuoted } from './absence.ts';
import { numbersIn } from './numbers.ts';
import { wordNumbersIn } from './number-forms.ts';
import { type CheckedText, type LineCount, type ScopeWords, type Sentence } from './types.ts';

/**
 * The words of scope a host may pass as they are, or replace: words of the language and of the product, never of a domain. `sourceWide` says a figure is a total of the whole source; `byScope` says it is of the input an
 * analysis read, of a read or page, of what was not retrieved or of the members of a group.
 */
export const DEFAULT_SCOPE_WORDS: ScopeWords = {
  sourceWide: [
    'in total',
    'in all',
    'all told',
    'altogether',
    'overall',
    'source-wide',
    'the source holds',
    'the source has',
    'the source contains',
    'in the source',
    'across the source',
    'of the source',
    'throughout the source',
    'the whole source',
    'the entire source',
    'in the database',
    'the database holds',
    'the whole database',
    'in the graph',
    'the graph holds',
    'the graph has',
    'the whole graph',
    'in the dataset',
    'in the data',
  ],
  byScope: {
    [COUNT_SCOPES.input]: ['in the input', 'of the input', 'within the input', 'the input read', 'the input holds', 'the input held', 'the input has', 'the input had', 'the input contains', 'the analysed input', 'the analyzed input'],
    [COUNT_SCOPES.page]: ['the read', 'this read', 'the reads', 'on the page', 'on this page', 'in the result'],
    [COUNT_SCOPES.notRetrieved]: ['not yet retrieved', 'not retrieved', 'left to retrieve'],
    [COUNT_SCOPES.members]: ['members', 'member'],
  },
};

const phrasePattern = (phrase: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}_-])${phrase.trim().split(/\s+/u).map(escapeRegex).join('\\s+')}(?![\\p{L}\\p{N}_-])`, 'iu');

/** Whether a text holds one of the phrases, whole, case aside. */
const holdsPhrase = (text: string, phrases: readonly string[]): boolean => phrases.some((phrase) => phrase.trim() !== '' && phrasePattern(phrase).test(text));

/** `one` that is a pronoun or a part of a set (`one of`, `no one`, `the one`), which states no figure. */
const PRONOUN_ONE = /(?<![\p{L}\p{N}_-])(?:no|the|each|any|this|that|every)\s+$/iu;

/** `a single` and `a lone`: the figure one. */
const A_SINGLE = /(?<![\p{L}\p{N}_-])a\s+(?:single|lone)(?![\p{L}\p{N}_-])/iu;

/** Where a clause of a sentence ends: a mark of punctuation followed by a space or the end (so that `1,200` and `0.5` stay whole), or a word that turns the sentence. */
const CLAUSE_BREAK = /[.;:!?,](?=\s|$)|(?<![\p{L}\p{N}_-])(?:but|and yet|although|whereas|while)(?![\p{L}\p{N}_-])/iu;

const clausesIn = (text: string): string[] => text.split(new RegExp(CLAUSE_BREAK.source, 'giu')).filter((clause) => clause.trim() !== '');

/** The figures a clause states: those in digits, and those in words (the words from one to ten included, `one` as a pronoun left out), each marked by whether it was written in words. */
function figuresOf(text: string): Map<string, { readonly inWords: boolean }> {
  const figures = new Map<string, { readonly inWords: boolean }>();
  for (const figure of numbersIn(text)) figures.set(figure, { inWords: false });
  const spoken = (value: string): void => {
    if (!figures.has(value)) figures.set(value, { inWords: true });
  };
  for (const found of wordNumbersIn(text)) {
    const pronoun = found.value === '1' && (PRONOUN_ONE.test(text.slice(Math.max(0, found.index - 12), found.index)) || /^\s+of(?![\p{L}])/iu.test(text.slice(found.index + found.length)));
    if (!pronoun) spoken(found.value);
  }
  if (A_SINGLE.test(text)) spoken('1');
  return figures;
}

/**
 * A count may be stated only within the scope it was counted over, with its label. When the host gives words of scope, each clause of a sentence is read for the figures it states. A figure that a cited line holds labelled counts
 * of, none of them a count of the source's total (scope `source-total`), is kept only when the sentence states the scope of one of those counts, in the clause of the figure or, when no clause of the sentence speaks of the whole source, anywhere
 * in the sentence; a clause that speaks of the whole source and states no such scope removes it. A clause of absence that speaks of the whole source states the figure zero. A figure of a count that is a bound or an estimate must
 * be written in digits, where the check of its label reads it: in words it carries no label. A figure no cited line holds a labelled count of is left to the other checks.
 */
export function countScopesHold(sentence: Sentence, assembled: CheckedText): boolean {
  const words = assembled.scopeWords;
  const counts = assembled.lineCounts;
  if (words === undefined || counts === undefined) return true;
  const cited: LineCount[] = [...new Set(sentence.cites)].flatMap((cite) => counts.get(cite) ?? []);
  if (cited.length === 0) return true;
  const text = withoutQuoted(sentence.text.normalize('NFC'));
  const wholeAnywhere = holdsPhrase(text, words.sourceWide);
  const scopedAnywhere = (scope: string): boolean => !wholeAnywhere && holdsPhrase(text, words.byScope[scope] ?? []);
  for (const clause of clausesIn(text)) {
    const whole = holdsPhrase(clause, words.sourceWide);
    const figures = figuresOf(clause);
    const open = withoutBounds(clause);
    if (whole && (ABSENT_CLAUSE.test(open) || DENIES.test(open)) && !figures.has('0')) figures.set('0', { inWords: true });
    for (const [figure, { inWords }] of figures) {
      const same = cited.filter((count) => count.value !== undefined && String(count.value) === figure);
      if (same.length === 0 || same.some((count) => count.scope === COUNT_SCOPES.sourceTotal)) continue;
      const scoped = same.some((count) => holdsPhrase(clause, words.byScope[count.scope] ?? []) || scopedAnywhere(count.scope));
      if (!scoped) return false;
      if (inWords && figure !== '0' && same.every((count) => count.quality !== 'exact')) return false;
    }
  }
  return true;
}
