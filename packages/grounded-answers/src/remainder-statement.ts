import { elementTypeName, namesType } from './counts.ts';
import { wordNumbersIn } from './number-forms.ts';
import { QUOTED } from './patterns.ts';
import type { CheckedText, Remainder, Sentence } from './types.ts';

type StatementKind = 'absence' | 'exact' | 'atLeast' | 'moreThan' | 'atMost' | 'about';

interface Statement {
  readonly kind: StatementKind;
  readonly value: number;
  /** The span of the sentence that states the quantity. */
  readonly start: number;
  readonly end: number;
}

export interface RemainderStatements {
  /** False when a remainder statement of the sentence is not backed by the remainder of the reads it cites. */
  readonly holds: boolean;
  /** The sentence with the verified quantities blanked to the same length, for the number and count checks that follow. */
  readonly sentence: Sentence;
}

const PREDICATE =
  /(?<![\p{L}\p{N}_-])(?:remain|remains|remaining|(?:is|are)\s+left|left\s+to\s+retrieve|not\s+yet\s+retrieved|to\s+retrieve)(?![\p{L}\p{N}_-])/giu;

const QUALIFIERS: readonly { readonly pattern: RegExp; readonly kind: StatementKind }[] = [
  { pattern: /(?<![\p{L}\p{N}_-])no\s+more\s+than\s+$/iu, kind: 'atMost' },
  { pattern: /(?<![\p{L}\p{N}_-])more\s+than\s+$/iu, kind: 'moreThan' },
  { pattern: /(?<![\p{L}\p{N}_-])at\s+least\s+$/iu, kind: 'atLeast' },
  { pattern: /(?<![\p{L}\p{N}_-])at\s+most\s+$/iu, kind: 'atMost' },
  { pattern: /(?<![\p{L}\p{N}_-])up\s+to\s+$/iu, kind: 'atMost' },
  { pattern: /(?<![\p{L}\p{N}_-])(?:about|around|roughly)\s+$/iu, kind: 'about' },
  { pattern: /≥\s?$/u, kind: 'atLeast' },
  { pattern: /≤\s?$/u, kind: 'atMost' },
  { pattern: /~\s?$/u, kind: 'about' },
];

/** A bound or an approximation the closed list does not read: a bare number after one of them is no exact number, and the sentence stays under the existing checks. */
const OTHER_BOUND = /(?:(?<![\p{L}\p{N}_-])(?:over|under|fewer\s+than|less\s+than|upwards\s+of|in\s+excess\s+of|approximately|approx\.?|circa|nearly|almost|some|an\s+estimated|estimated)\s+|[≈><≳≲⩾⩽]\s?)$/iu;
/** A `no` or `not` before a number word (`no one remains`) is an absence in other words, not a number. */
const NEGATED_NUMBER = /(?<![\p{L}\p{N}_-])(?:no|not)\s+$/iu;
/** What may follow a predicate for it to end its clause: the end, a punctuation mark, a joining word, or the retrieval tail of the forms (`remain to be retrieved`). A predicate that goes on into other words (`remain valid`, `remaining widgets`) is no statement of what remains. */
const CLAUSE_END = /^\s*(?:$|[.,;:!?)\]]|(?:and|but|or|so|while|though)(?![\p{L}])|to\s+be\s+retrieved|to\s+retrieve|not\s+yet\s+retrieved)/iu;
const CURLY_QUOTED = /“[^”]*”|‘[^’]*’/gu;
const ABSENCE = /(?<![\p{L}\p{N}_-])(nothing|none|zero|no\s+more|no\s+further|no\s+other)\s*$/iu;
const ABSENCE_WITH_NOUN = /(?<![\p{L}\p{N}_-])no\s+(?:more|further|other)(?:\s+\p{L}+){1,2}\s*$/iu;
const GAP_STOP = new Set(['than', 'of', 'the', 'and', 'but', 'that', 'which', 'to', 'a', 'an', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were']);
const DIGITS_AT_END = /(?<![\p{L}\p{N}_.,-])(\d[\d,]*(?:\.\d+)?)(\s+or\s+more)?\s*$/iu;

/** The number a text ends with, in digits or in words, with the place it starts at. */
function numberAtEnd(before: string): { readonly value: number; readonly start: number; readonly end: number; readonly orMore: boolean } | undefined {
  const digits = DIGITS_AT_END.exec(before);
  if (digits !== null && digits[1] !== undefined) {
    const value = Number(digits[1].replaceAll(',', ''));
    if (Number.isNaN(value)) return undefined;
    const start = digits.index + digits[0].indexOf(digits[1]);
    return { value, start, end: digits.index + digits[0].trimEnd().length, orMore: digits[2] !== undefined };
  }
  const orMore = /\s+or\s+more\s*$/iu.exec(before);
  const body = orMore === null ? before.trimEnd() : before.slice(0, orMore.index);
  const tokens = [...body.matchAll(/\S+/gu)];
  for (let count = Math.min(6, tokens.length); count >= 1; count -= 1) {
    const first = tokens[tokens.length - count];
    if (first === undefined) continue;
    const candidate = body.slice(first.index);
    const read = wordNumbersIn(candidate);
    const only = read.length === 1 ? read[0] : undefined;
    if (only === undefined || only.index !== 0 || only.length !== candidate.length || !/^\d+$/u.test(only.value)) continue;
    if (first.index > 0 && /[\p{L}\p{N}_-]$/u.test(body.slice(0, first.index))) continue;
    return { value: Number(only.value), start: first.index, end: body.length + (orMore === null ? 0 : orMore[0].trimEnd().length), orMore: orMore !== null };
  }
  return undefined;
}

const typeNamesOf = (assembled: CheckedText): string[] => {
  const ended = [...(assembled.elementEnds?.values() ?? [])].flatMap((ends) => ends.map(([type]) => elementTypeName(`entity ${type}`)));
  return [...new Set([...(assembled.elementTypes === undefined ? [] : [...assembled.elementTypes.values()].map(elementTypeName)), ...ended, 'entity', 'relationship', 'element'])];
};

/** The words, at most two and none of them a function word or the name of an element type, that may stand between a quantity and the predicate (`no further matches to retrieve`, `5 matches remain`); the text before them, or nothing when they are not such words. */
function withoutGap(before: string, types: readonly string[]): string | undefined {
  const gap = /((?:\s+\p{L}+){1,2})\s*$/u.exec(before);
  if (gap === null) return undefined;
  const text = (gap[1] ?? '').trim();
  if (text.split(/\s+/u).some((word) => GAP_STOP.has(word.toLowerCase())) || types.some((name) => namesType(text, name))) return undefined;
  return before.slice(0, gap.index);
}

/** The quantity a text states right before a remainder predicate, in the closed forms; `undefined` for any other form. */
function statementBefore(before: string, types: readonly string[]): Statement | undefined {
  const direct = quantityAtEnd(before);
  if (direct !== undefined) return direct;
  const head = withoutGap(before, types);
  if (head === undefined) return undefined;
  const gapped = quantityAtEnd(head);
  if (gapped !== undefined && gapped.kind !== 'absence') return gapped;
  const noun = ABSENCE_WITH_NOUN.exec(before);
  return noun === null ? gapped : { kind: 'absence', value: 0, start: noun.index, end: noun.index + noun[0].trimEnd().length };
}

function quantityAtEnd(before: string): Statement | undefined {
  const number = numberAtEnd(before);
  if (number !== undefined) {
    if (number.orMore) return { kind: 'atLeast', value: number.value, start: number.start, end: number.end };
    const head = before.slice(0, number.start);
    for (const { pattern, kind } of QUALIFIERS) {
      const found = pattern.exec(head);
      if (found !== null) return { kind, value: number.value, start: found.index, end: number.end };
    }
    if (OTHER_BOUND.test(head) || NEGATED_NUMBER.test(head)) return undefined;
    return number.value === 0 ? { kind: 'absence', value: 0, start: number.start, end: number.end } : { kind: 'exact', value: number.value, start: number.start, end: number.end };
  }
  const plain = ABSENCE.exec(before);
  return plain === null ? undefined : { kind: 'absence', value: 0, start: plain.index, end: plain.index + plain[0].trimEnd().length };
}

const statementsIn = (sentence: Sentence, assembled: CheckedText): Statement[] => {
  const text = sentence.text.replace(QUOTED, (quoted) => ' '.repeat(quoted.length)).replace(CURLY_QUOTED, (quoted) => ' '.repeat(quoted.length));
  const types = typeNamesOf(assembled);
  return [...text.matchAll(PREDICATE)].flatMap((predicate) => {
    if (!CLAUSE_END.test(text.slice(predicate.index + predicate[0].length))) return [];
    const statement = statementBefore(text.slice(0, predicate.index), types);
    if (statement === undefined) return [];
    // a bare `to retrieve` belongs to a statement of further matches (`no further matches to retrieve`), not to a purpose (`3 calls to retrieve them`)
    const bare = /^to\s+retrieve$/iu.test(predicate[0]) && !/^no\s+(?:more|further|other)(?![\p{L}])/iu.test(text.slice(statement.start, statement.end));
    return bare ? [] : [statement];
  });
};

/** Whether the remainder of a read backs the statement: an absence only an exact zero, an exact number only an exact remainder of that value, a lower bound an exact or lower-bound remainder at least as large, a strict lower bound one that is larger, an upper bound only an exact remainder at most as large, an estimate only an estimated remainder of that value; an unknown or an omitted remainder backs nothing. */
function backs(statement: Statement, remainder: Remainder): boolean {
  if (remainder.omitted === true || remainder.value === undefined) return false;
  const { quality, value } = remainder;
  switch (statement.kind) {
    case 'absence':
      return quality === 'exact' && value === 0;
    case 'exact':
      return quality === 'exact' && value === statement.value;
    case 'atLeast':
      return (quality === 'exact' || quality === 'lowerBound') && value >= statement.value;
    case 'moreThan':
      return (quality === 'exact' || quality === 'lowerBound') && value > statement.value;
    case 'atMost':
      return quality === 'exact' && value <= statement.value;
    case 'about':
      return quality === 'estimated' && value === statement.value;
  }
}

/**
 * A sentence that says what remains, in a closed form, is backed only by the remainder (`coverage.notRetrieved`) of the source reads and coverage lines it cites; each such remainder must back it, one that is unrelated (an element, a description, an application read) is ignored, and a statement that cites none is not backed.
 * Where it holds, the quantity it verified is blanked in the sentence returned, so the number and count checks that follow read every other number as before. Without `remainders` on the checked text the rule does not run.
 */
export function remainderStatementsOf(sentence: Sentence, assembled: CheckedText): RemainderStatements {
  const remainders = assembled.remainders;
  if (remainders === undefined) return { holds: true, sentence };
  const statements = statementsIn(sentence, assembled);
  if (statements.length === 0) return { holds: true, sentence };
  const relevant = [...new Set(sentence.cites)].flatMap((cite) => {
    const found = remainders.get(cite);
    return found === undefined ? [] : [found];
  });
  const holds = relevant.length > 0 && statements.every((statement) => relevant.every((remainder) => backs(statement, remainder)));
  if (!holds) return { holds, sentence };
  const blanked = statements.reduce((text, statement) => text.slice(0, statement.start) + ' '.repeat(statement.end - statement.start) + text.slice(statement.end), sentence.text);
  return { holds, sentence: { ...sentence, text: blanked } };
}
