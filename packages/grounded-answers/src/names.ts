import { identifierTokens, occursWhole, titleAndIdOf, words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { CAPITALISED, IDENTIFIER_LIKE, QUOTED } from './patterns.ts';
import { isTemporalPartOf, writtenNumbersIn } from './numbers.ts';

/** The ordinary words a sentence may start with or hold in a capital without naming anything: articles, determiners, small number words, prepositions and conjunctions: language, never a word of a domain. The words of a domain (a shape of a typology, a type) come from the text sent and the instructions the model was given. */
export const STRUCTURAL_VOCABULARY: ReadonlySet<string> = new Set([
  'i', 'the', 'a', 'an', 'any', 'this', 'that', 'these', 'those', 'both', 'each', 'every', 'all', 'no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'several', 'some', 'many', 'few',
  'another', 'other', 'it', 'its', 'they', 'them', 'their', 'we', 'our', 'there', 'here', 'at', 'in', 'on', 'of', 'by', 'for', 'from', 'with', 'to', 'and', 'or', 'but', 'as', 'is', 'are', 'was', 'were', 'also', 'between', 'within',
  'through',
]);

/**
 * Linking and summing words that open a sentence and are written with a capital by grammar alone. A fixed list of the code, never taken from a file. A capitalised first word that is none of these, and whose
 * lower-case, singular or stem form is not an ordinary word of the text sent (a word that is not part of a title or an id), is still taken for a name that was not sent.
 */
export const SENTENCE_OPENERS: ReadonlySet<string> = new Set([
  'taken', 'together', 'overall', 'altogether', 'collectively', 'combined', 'additionally', 'furthermore', 'moreover', 'however', 'therefore', 'thus', 'across', 'among', 'alongside', 'beyond', 'according',
  'based', 'given', 'where', 'while', 'when', 'since', 'because', 'although', 'none', 'neither', 'either', 'only', 'per', 'without', 'nothing', 'which', 'whose', 'such', 'most', 'more',
]);

/** Whether a capitalised first word of a sentence is an ordinary word of the text sent: itself, its singular (a plural s or es off), or a stem of five letters or more that a word of the text begins with. Only ordinary words count: the words of a title or an id are names, and a made-up name that is a variant or a prefix of one must not pass. */
function ordinaryOpener(lower: string, ordinary: ReadonlySet<string>): boolean {
  if (SENTENCE_OPENERS.has(lower)) return true;
  const forms = [lower, lower.replace(/s$/u, ''), lower.replace(/es$/u, '')];
  return forms.some((form) => {
    if (ordinary.has(form)) return true;
    if (form.length < 5) return false;
    for (const word of ordinary) if (word.startsWith(form)) return true;
    return false;
  });
}

/** The words of the text sent that are not part of a title or an id of an element: the ordinary words of its lines, its types and its relationship types. */
function ordinaryWords(assembled: CheckedText): Set<string> {
  const names = new Set<string>();
  for (const line of assembled.lines.values()) for (const name of titleAndIdOf(line.normalize('NFC'))) for (const word of words(name)) names.add(word);
  return new Set([...words(assembled.text.normalize('NFC'))].filter((word) => !names.has(word)));
}

/** The text a sentence's names are checked against: all of it, or, for a sentence that cites only the lines of reads, the lines it cites. */
export function namesScopeOf(sentence: Sentence, assembled: CheckedText): CheckedText {
  const reads = assembled.readKeys;
  const descriptions = assembled.descriptionKeys;
  const meanings = descriptions === undefined ? [] : sentence.cites.filter((cite) => descriptions.has(cite));
  const onlyLines = sentence.cites.length > 0 && sentence.cites.every((cite) => reads?.has(cite) === true || descriptions?.has(cite) === true);
  if (!onlyLines) {
    // a sentence that cites an element and a meaning is checked against the text sent and the meanings it cites
    if (meanings.length === 0) return assembled;
    return { ...assembled, text: [assembled.text, ...meanings.map((cite) => assembled.lines.get(cite) ?? '')].join('\n') };
  }
  const lines = new Map(sentence.cites.flatMap((cite) => (assembled.lines.has(cite) ? [[cite, assembled.lines.get(cite) ?? ''] as const] : [])));
  return { ...assembled, text: [...lines.values()].join('\n'), lines };
}

export function namesHold(sentence: Sentence, assembled: CheckedText): boolean {
  const sent = assembled.text.normalize('NFC');
  const known = words(sent);
  const toldWords = new Set(assembled.knownWords ?? []);
  const ordinary = ordinaryWords(assembled);
  const sentTokens = identifierTokens(sent);
  const text = sentence.text.normalize('NFC');
  // a quoted date or time that is an exact part of an instant of the text sent is found where that instant stands
  for (const quoted of text.matchAll(QUOTED)) if (!occursWhole(quoted[1] ?? '', sent) && !isTemporalPartOf(quoted[1] ?? '', [sent])) return false;
  // a decimal point between digits is not the end of a sentence: it is taken out so that what follows is not read as the start of one
  const unquoted = text.replace(QUOTED, ' ').replace(/(\d)\.(\d)/gu, '$1 $2');
  for (const token of unquoted.match(IDENTIFIER_LIKE) ?? []) {
    // a word joined with underscores between letters or digits is one name (a relationship type): it is found whole in the text sent, never as a mix of the parts of others; Markdown emphasis around a word is not one
    if (!sentTokens.has(token) && token.split('-').some((part) => /[\p{L}\p{N}]_[\p{L}\p{N}]/u.test(part) && !known.has(part.replace(/^_+|_+$/gu, '').toLowerCase()))) return false;
    if (!/\d/.test(token) || !/[\p{L}_-]/u.test(token)) continue;
    // a date written as a part of an instant of the text sent is no identifier to find whole
    if (!sentTokens.has(token) && !isTemporalPartOf(token, [sent])) return false;
  }
  // a key of a property written with a capital inside (`paidValue`) is a name the text sent gave when it holds that word whole: its capital is not the start of a name
  const withoutIdentifiers = unquoted.replace(IDENTIFIER_LIKE, (token) => (/\d/.test(token) || (/\p{Ll}\p{Lu}/u.test(token) && sentTokens.has(token)) ? ' '.repeat(token.length) : token));
  const countedWords = writtenNumbersIn(unquoted, assembled).filter((number) => number.counting);
  const withoutCountWords = countedWords.reduce((blanked, counted) => blanked.slice(0, counted.index) + ' '.repeat(counted.length) + blanked.slice(counted.index + counted.length), withoutIdentifiers);
  for (const found of withoutCountWords.matchAll(CAPITALISED)) {
    const lower = found[0].toLowerCase();
    if (STRUCTURAL_VOCABULARY.has(lower) || known.has(lower) || toldWords.has(lower)) continue;
    const opensSentence = /(^\s*|[.!?]\s+)$/u.test(withoutCountWords.slice(0, found.index));
    if (opensSentence && ordinaryOpener(lower, ordinary)) continue;
    return false;
  }
  return true;
}
