import { NUMBER_TOKEN } from './patterns.ts';

const normalise = (token: string): string => token.replaceAll(',', '').replace(/^\+/, '');

/** The value 0 to 9 of a decimal digit of any script: its place in its run of ten, every run of Unicode decimal digits being whole sets of ten. */
function digitValue(digit: string): string {
  const point = digit.codePointAt(0) ?? 0;
  let start = point;
  while (/^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start -= 1;
  return String((point - start) % 10);
}

/** The separators of other scripts between digits (the Arabic thousands and decimal separators, the full-width comma and full stop) and the ASCII ones they stand for. */
const DIGIT_SEPARATORS: ReadonlyMap<string, string> = new Map([['٬', ','], ['٫', '.'], ['，', ','], ['．', '.']]);

/**
 * The text with every decimal digit of any script (`\p{Nd}`: full-width, Arabic-Indic and the rest) written as the ASCII digit it stands for, and the separators of those scripts between two digits as `,` and `.`, with the
 * place in the text that each place of the result came from (and the length of the text, for the end): a digit outside the first plane takes two places of the text and one of the result.
 */
function withAsciiDigits(text: string): { readonly text: string; readonly from: readonly number[] } {
  let out = '';
  const from: number[] = [];
  let at = 0;
  let before = '';
  const chars = [...text];
  chars.forEach((char, position) => {
    const separator = DIGIT_SEPARATORS.get(char);
    const between = separator !== undefined && /^\p{Nd}$/u.test(before) && /^\p{Nd}$/u.test(chars[position + 1] ?? '');
    const written = between ? (separator ?? char) : /^\p{Nd}$/u.test(char) && !/^\d$/u.test(char) ? digitValue(char) : char;
    out += written;
    for (let index = 0; index < written.length; index += 1) from.push(at);
    at += char.length;
    before = char;
  });
  from.push(at);
  return { text: out, from };
}

const SCALE_FACTORS: ReadonlyMap<string, bigint> = new Map([['hundred', 100n], ['thousand', 1000n], ['million', 1000000n], ['billion', 1000000000n], ['trillion', 1000000000000n], ['dozen', 12n]]);
const SCALE_AFTER = /^\s*(hundred|thousand|million|billion|trillion|dozen)(?![\p{L}\p{N}_])/iu;
const SCALE_THEN = /^\s*(thousand|million|billion|trillion)(?![\p{L}\p{N}_])/iu;

/** The scale words that follow a number written in digits, as the factor they give and the length they take: `thousand`, `million`, `dozen`, and `hundred thousand` (a hundred is followed by a larger scale only). */
function scaleAfter(text: string): { readonly factor: bigint; readonly length: number; readonly half?: true; readonly plus?: bigint } | undefined {
  const half = /^\s+and\s+a\s+half\s+(hundred|thousand|million|billion|trillion|dozen)(?![\p{L}\p{N}_])/iu.exec(text);
  if (half !== null) return { factor: SCALE_FACTORS.get((half[1] ?? '').toLowerCase()) ?? 1n, length: half[0].length, half: true };
  const first = SCALE_AFTER.exec(text);
  if (first === null) return undefined;
  const factor = SCALE_FACTORS.get((first[1] ?? '').toLowerCase()) ?? 1n;
  const then = first[1]?.toLowerCase() === 'hundred' ? SCALE_THEN.exec(text.slice(first[0].length)) : null;
  const scaled = then === null ? { factor, length: first[0].length } : { factor: factor * (SCALE_FACTORS.get((then[1] ?? '').toLowerCase()) ?? 1n), length: first[0].length + then[0].length };
  // `4 thousand 2 hundred`, `1 million 2 hundred thousand`, `1 million 2 thousand 3 hundred`: a whole number of a smaller scale that goes on from a scale of a thousand or more; the scales it takes in go down
  const more = scaled.factor >= 1000n ? /^\s+(\d{1,3})(?=\s)/u.exec(text.slice(scaled.length)) : null;
  const inner = more === null ? undefined : scaleAfter(text.slice(scaled.length + more[0].length));
  if (more === null) return scaled;
  // `4 thousand 5 members`: whole ones that go on from the scale with no scale of their own are 4005
  if (inner === undefined) return { ...scaled, length: scaled.length + more[0].length, plus: BigInt(more[1] ?? '0') };
  if (inner.half === true || inner.factor >= scaled.factor) return scaled;
  const joined = scaled.length + more[0].length + inner.length;
  // `4 thousand 2 hundred and 5`: the ones after the hundreds
  const ones = inner.factor === 100n && inner.plus === undefined ? /^\s+and\s+(\d{1,2})(?=[\s.,;!?]|$)/u.exec(text.slice(joined)) : null;
  const total = BigInt(more[1] ?? '0') * inner.factor + (inner.plus ?? 0n) + BigInt(ones?.[1] ?? '0');
  return { ...scaled, length: joined + (ones?.[0].length ?? 0), plus: total };
}

/** The digits of a number with a point (`1.2`) times a whole factor, as the digits a line would write: no point when the result is whole. */
function scaledDigits(number: string, factor: bigint): string {
  const negative = number.startsWith('-');
  const [whole = '0', fraction = ''] = number.replace(/^[-+]/, '').split('.');
  const product = BigInt(`${whole}${fraction}` || '0') * factor;
  const places = fraction.length;
  const text = product.toString().padStart(places + 1, '0');
  const split = text.length - places;
  const tail = text.slice(split).replace(/0+$/u, '');
  return `${negative ? '-' : ''}${text.slice(0, split)}${tail === '' ? '' : `.${tail}`}`;
}

/** The number a digit figure and the scale words after it state: `1.2 million`, and `1 and a half million` for a whole figure. */
const scaledValue = (value: string, scale: { readonly factor: bigint; readonly half?: true; readonly plus?: bigint }): string => {
  const sign = value.startsWith('-') ? '-' : '';
  const figure = value.replace(/^[-+]/u, '');
  const base = scale.half === true && /^\d+$/u.test(figure) ? (BigInt(figure) * scale.factor + scale.factor / 2n).toString() : scaledDigits(figure, scale.factor);
  const sum = scale.plus !== undefined && /^\d+$/u.test(base) ? (BigInt(base) + scale.plus).toString() : base;
  return `${sign}${sum}`;
};

const NUMBER_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const NUMBER_TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALE_WORDS = ['hundred', 'thousand', 'million', 'billion', 'trillion'];
/** A figure written in words that names a group (`of the two`, `among the three`) or is the pronoun `one` (`the other one`) is no figure; and the `of` after a figure and before another number makes a share of a group (`nine of the two`, `one of two`), and no other `of` does (`nine of all`, `nine of a kind`). */
const SPOKEN_GROUP = /(?<![\p{L}])(?:of|among|amongst|between|from|out\s+of)\s+(?:the|these|those|both|all)\s+$/iu;
const SPOKEN_SHARE_OF = new RegExp(`(?<![\\p{L}])(?:\\d|${[...NUMBER_UNITS, ...NUMBER_TENS].join('|')})\\s+of\\s+(?:(?:the|these|those|both|all)\\s+)?$`, 'iu');
const SPOKEN_BARE_GROUP = /(?<![\p{L}])(?:of|among|amongst|between|from|out\s+of)\s+$/iu;
const SPOKEN_FIGURE_VERB = /(?<![\p{L}])(?:has|have|had|with|at|is|was|shows?|holds?|reads?)\s+$/iu;
/** `Nine is the largest`, `Nine is Parcel P-2's largest`, `Nine is easily the largest`: a verb of being and at most three plain words (a name may carry a possessive) before the ranking word, no mark between. */
const SPOKEN_FIGURE_IS = /^\s*(?:is|was|are|were)(?![\p{L}])(?:\s+[\p{L}\p{N}'\u2019][\p{L}\p{N}_'\u2019-]*){0,3}\s*$/iu;
const SPOKEN_OTHER_ONE = /(?<![\p{L}])(?:other|another)\s+$/iu;
const SPOKEN_PARTITIVE = new RegExp(`^\\s+of\\s+(?:(?:the|these|those|both|all)\\s+)?(?:\\d|${[...NUMBER_UNITS, ...NUMBER_TENS].join('|')})(?![\\p{L}])`, 'iu');
/** `dozens`, `hundreds` and the like: a quantity of no stated size, which no line holds. */
const VAGUE_WORDS = ['dozens', 'hundreds', 'thousands', 'millions', 'billions', 'trillions'];
/** The ordinals of the same words (`first`, `twenty-first`, `hundredth`): a position, never a number; the number words that lead to one are no number. */
const ORDINAL_WORDS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'thirtieth', 'fortieth', 'fiftieth', 'sixtieth', 'seventieth', 'eightieth', 'ninetieth', 'hundredth', 'thousandth', 'millionth', 'billionth', 'trillionth'];
const WORD_ALTERNATIVES = [...NUMBER_UNITS, ...NUMBER_TENS, ...SCALE_WORDS, 'dozen', 'score', 'nil', ...VAGUE_WORDS, ...ORDINAL_WORDS].sort((first, second) => second.length - first.length).join('|');
/** A run of number words, joined by white space, hyphens or `and`, with the article, `half a`, `a half` or `a quarter` that may open it (`a hundred`, `half a dozen`, `a half million`, `one-hundred-and-five`): where a written number may be. */
const NUMBER_RUN = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:(?:a\\s+few|a\\s+couple(?:\\s+of)?|several|many|some|few)\\s+)?(?:(?:half\\s+)?an?\\s+|an?\\s+(?:half|quarter)\\s+)?(?:${WORD_ALTERNATIVES})(?:(?:\\s+|-)(?:and(?:\\s+|-))?(?:${WORD_ALTERNATIVES}))*(?![\\p{L}\\p{N}_])`, 'giu');

interface WordToken {
  readonly word: string;
  readonly index: number;
  readonly end: number;
}

/** The value of a cardinal written in words, from zero to ninety-nine (`twenty-five` is 25). */
function numberWordValue(word: string): string {
  const [head = '', unit] = word.toLowerCase().split('-');
  const tens = NUMBER_TENS.indexOf(head);
  return String(tens >= 0 ? (tens + 2) * 10 + (unit === undefined ? 0 : NUMBER_UNITS.indexOf(unit)) : NUMBER_UNITS.indexOf(head));
}

const isGroupWord = (word: string | undefined): boolean => word !== undefined && word !== 'zero' && (NUMBER_UNITS.includes(word) || NUMBER_TENS.includes(word));

/**
 * One written number from the token at `from`: its value as the digits a line would write (a quantity of no stated size is its word), and where it ends. Undefined when no number starts there. `a` opens a hundred, a scale
 * or a dozen (`a hundred and five`, `a thousand two hundred`) and `half a` a half of one. A hundred or a dozen comes once to a group, the scales go down (`one million one thousand`), and `and` joins only ones and tens, with a scale that goes down after them (`one hundred and five thousand`), to
 * what comes before it (never `one hundred and two hundred`); a number ends before the words that break these rules, and before the group that breaks the order of the scales.
 */
function readWrittenNumber(tokens: readonly WordToken[], from: number): { readonly value: string; readonly next: number } | undefined {
  let at = from;
  const first = tokens[at]?.word ?? '';
  // `several thousand`, `a few hundred`: a size, said by a quantifier and a scale, and no number a line can hold
  const couple = first === 'a' && tokens[at + 1]?.word === 'couple' ? (tokens[at + 2]?.word === 'of' ? 3 : 2) : 0;
  const quantifier = couple > 0 ? 'a couple' : first === 'a' && tokens[at + 1]?.word === 'few' ? 'a few' : ['several', 'many', 'some', 'few'].includes(first) ? first : undefined;
  if (quantifier !== undefined) {
    const width = couple > 0 ? couple : quantifier === 'a few' ? 2 : 1;
    const scale = tokens[at + width]?.word ?? '';
    return SCALE_WORDS.includes(scale) || scale === 'dozen' ? { value: `${quantifier} ${scale}`, next: at + width + 1 } : undefined;
  }
  // `a half million`, `a quarter million`: a half or a quarter of a scale
  const fraction = /^an?$/u.test(first) ? ['half', 'quarter'].indexOf(tokens[at + 1]?.word ?? '') : -1;
  const fractional = SCALE_FACTORS.get(tokens[at + 2]?.word ?? '');
  if (fraction >= 0 && fractional !== undefined) return { value: (fractional / (fraction === 0 ? 2n : 4n)).toString(), next: at + 3 };
  const half = first === 'half' && /^an?$/u.test(tokens[at + 1]?.word ?? '');
  const article = half || /^an?$/u.test(first);
  if (half) at += 2;
  else if (article) at += 1;
  const head = tokens[at]?.word ?? '';
  if (VAGUE_WORDS.includes(head)) return article ? undefined : { value: head, next: at + 1 };
  if (article && head !== 'dozen' && head !== 'score' && !SCALE_WORDS.includes(head)) return undefined;
  if (half) return { value: ((SCALE_FACTORS.get(head) ?? 1n) / 2n).toString(), next: at + 1 };
  if (head === 'zero' || head === 'nil') return article ? undefined : { value: '0', next: at + 1 };
  // `a score` is twenty; `score` alone is no number
  if (head === 'score') return article ? { value: '20', next: at + 1 } : undefined;
  let total = 0n;
  let current = article ? 1n : 0n;
  let lastScale = Number.POSITIVE_INFINITY;
  let next = at;
  let value = 0n;
  // where the number ends if a scale breaks the order of the scales: after the last scale that was in order
  let committed: { readonly next: number; readonly value: bigint } | undefined;
  for (let index = at; index < tokens.length; index += 1) {
    const word = tokens[index]?.word ?? '';
    const low = current % 100n;
    const unit = NUMBER_UNITS.indexOf(word);
    const tens = NUMBER_TENS.indexOf(word);
    const rank = SCALE_WORDS.indexOf(word);
    if (word === 'and') {
      // `one hundred and five`, `one thousand and five`: after a hundred or a scale, before ones and tens that no hundred, scale or dozen follows
      let end = index + 1;
      while (isGroupWord(tokens[end]?.word)) end += 1;
      const stopper = tokens[end]?.word ?? '';
      const stopperRank = SCALE_WORDS.indexOf(stopper);
      if (end === index + 1 || stopper === 'hundred' || stopper === 'dozen' || (stopperRank > 0 && stopperRank >= lastScale) || !SCALE_WORDS.includes(tokens[index - 1]?.word ?? '')) break;
      continue;
    }
    if (unit > 0 && unit < 10 && (low === 0n || (low >= 20n && low % 10n === 0n))) current += BigInt(unit);
    else if (unit >= 10 && low === 0n) current += BigInt(unit);
    else if (tens >= 0 && low === 0n) current += BigInt((tens + 2) * 10);
    else if (word === 'hundred' && current > 0n && current < 100n) current *= 100n;
    else if (word === 'dozen' && current > 0n && current < 100n && total === 0n) return { value: (current * 12n).toString(), next: index + 1 };
    else if (rank > 0 && current > 0n && rank < lastScale) {
      total += current * (SCALE_FACTORS.get(word) ?? 1n);
      current = 0n;
      lastScale = rank;
      next = index + 1;
      value = total;
      committed = { next, value };
      continue;
    } else if (rank > 0 && committed !== undefined) return { value: committed.value.toString(), next: committed.next };
    else break;
    next = index + 1;
    value = total + current;
  }
  return next === at ? undefined : { value: value.toString(), next };
}

const HALF_BEFORE_SCALE = /^\s+and\s+a\s+(half|quarter)\s+(hundred|thousand|million|billion|trillion|dozen)(?![\p{L}\p{N}_])/iu;
const HALF_AFTER_SCALE = /^\s+and\s+a\s+(half|quarter)(?![\p{L}\p{N}_])/iu;

/** Whether an ordinal and the number before it are one ordinal (`twenty-first`, `one hundred and fifth`, `twenty-one hundredth`): the units ordinals come after a tens word, a hundred or a scale, the tens and the teens after a hundred or a scale, `hundredth` and the larger after any group. */
function formsOrdinal(value: string, ordinal: string): boolean {
  if (!/^\d+$/u.test(value)) return false;
  const number = BigInt(value);
  if (number === 0n) return false;
  if (/^(?:hundredth|thousandth|millionth|billionth|trillionth)$/u.test(ordinal)) return true;
  if (/^(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)$/u.test(ordinal)) return number % 100n === 0n || (number % 100n >= 20n && number % 10n === 0n);
  return number % 100n === 0n;
}

/** The numbers a text writes in words, in order: `forty-two`, `four hundred`, `two million`, `a dozen`, `one and a half million`, `zero`, and the quantities of no stated size (`dozens`, `several thousand`). A scale word alone (`Thousand Oaks`) and an ordinal or the number words that form one with it (`hundredth`, `twenty-first`; not `twelve second-degree`) are none. */
function wordNumbersIn(text: string): { readonly index: number; readonly length: number; readonly value: string }[] {
  // where the last number read ends: `one and a half million` takes in the run `a half million` that follows its first word
  let taken = 0;
  return [...text.matchAll(NUMBER_RUN)].flatMap((run) => {
    const tokens = [...run[0].matchAll(/\p{L}+/gu)].map((found) => ({ word: found[0].toLowerCase(), index: run.index + found.index, end: run.index + found.index + found[0].length }));
    const out: { index: number; length: number; value: string }[] = [];
    for (let at = 0; at < tokens.length; ) {
      const read = readWrittenNumber(tokens, at);
      if (read === undefined) {
        at += 1;
        continue;
      }
      // `twenty-first`, `one hundred and fifth`: the number words that form one ordinal with the word after them are its, and no number; an ordinal that a hyphen joins to a word (`second-degree`) takes nothing in
      const joined = tokens[read.next]?.word === 'and' ? read.next + 1 : read.next;
      const ordinal = tokens[joined];
      if (ordinal !== undefined && ORDINAL_WORDS.includes(ordinal.word) && !/^-\p{L}/u.test(text.slice(ordinal.end, ordinal.end + 2)) && formsOrdinal(read.value, ordinal.word)) {
        at = joined + 1;
        continue;
      }
      const start = tokens[at]?.index ?? 0;
      // `1 and a half million`: the figure in digits takes in the `a half million` after it
      if (start < taken || (tokens[at]?.word === 'a' && (tokens[at + 1]?.word === 'half' || tokens[at + 1]?.word === 'quarter') && /\d\s+and\s+$/u.test(text.slice(Math.max(0, start - 12), start)))) {
        at = read.next;
        continue;
      }
      const end = tokens[read.next - 1]?.end ?? start;
      const last = tokens[read.next - 1]?.word ?? '';
      // `a score` is twenty only where nothing goes on from it (`is a score.`): `a score of 85` and `a score is listed` are a rating and a noun
      // and only after `is`, `was`, `than` or a word of about (`has a score.` is a noun)
      if (last === 'score' && !(/^\s*(?:[.,;:!?)]|$)/u.test(text.slice(end)) && !/(?<![\p{L}])there\s+(?:is|are|was|were)\s+$/iu.test(text.slice(0, start)) && /(?<![\p{L}])(?:is|are|was|were|than|about|around|nearly|almost|over|under|exactly|roughly)\s+$/iu.test(text.slice(0, start)))) {
        at = read.next;
        continue;
      }
      const before = HALF_BEFORE_SCALE.exec(text.slice(end));
      const after = SCALE_FACTORS.has(last) && /^\d+$/u.test(read.value) ? HALF_AFTER_SCALE.exec(text.slice(end)) : null;
      // `one and a half million` is 1500000 and `a million and a half` the same
      if (before !== null && /^\d+$/u.test(read.value)) {
        const factor = SCALE_FACTORS.get((before[2] ?? '').toLowerCase()) ?? 1n;
        out.push({ index: start, length: end + before[0].length - start, value: (BigInt(read.value) * factor + factor / (before[1]?.toLowerCase() === 'quarter' ? 4n : 2n)).toString() });
      } else if (after !== null) {
        out.push({ index: start, length: end + after[0].length - start, value: (BigInt(read.value) + (SCALE_FACTORS.get(last) ?? 1n) / (after[1]?.toLowerCase() === 'quarter' ? 4n : 2n)).toString() });
      } else out.push({ index: start, length: end - start, value: read.value });
      const pushed = out[out.length - 1];
      if (pushed !== undefined) taken = pushed.index + pushed.length;
      at = read.next;
    }
    return out;
  });
}

/** The values of the cardinals written in words from eleven up in a line of the text sent, quoted values included, and zero: a reply that restates `twenty-five` finds it where the line holds it. A quantity of no stated size is no value of a line. */
const writtenValuesOfLine = (line: string): string[] => [
  ...wordNumbersIn(line).map((found) => found.value).filter((value) => /^\d+$/u.test(value) && (value === '0' || Number(value) > 10)),
  // a property whose value the line writes as `none` holds none: the number zero
  ...(/\|\s*[\p{L}\p{N}_ -]+:\s*none(?![\p{L}\p{N}_-])/iu.test(line) ? ['0'] : []),
];

const NONE_WORD = /(?<![\p{L}\p{N}_-])none(?![\p{L}\p{N}_-])/giu;
/** The words before `none` in the closed forms that make it the number zero: `there are none`, `found none`, `has none`. */
const NONE_AFTER_WORDS = /(?<![\p{L}\p{N}_-])(?:there\s+(?:is|are|was|were)|found|returned|matched|has|have|had)\s+$/iu;
/** The words after `none` in the closed forms that make it the number zero: `none were found`. */
const NONE_BEFORE_WORDS = /^\s+(?:was|were|is|are)\s+(?:found|linked|connected|returned|matched|shared)(?![\p{L}\p{N}_-])/iu;
/** `none of the filters` (a noun after the determiner, not a number word: `none of these three` says of a counted set that it does not): the number zero only where a cited count is not known, an estimate or a lower bound (`labelled`); with every cited count exact or absent it is a quantifier (`None of the widgets is hidden`). */
const NONE_OF = new RegExp(`^\\s+of\\s+(?:the|these|those|its|their|his|her)\\s+(?!(?:(?:${NUMBER_TENS.join('|')})(?:-(?:${NUMBER_UNITS.join('|')}))?|${NUMBER_UNITS.join('|')}|${[...SCALE_WORDS, 'dozen'].join('|')})(?![\\p{L}\\p{N}_-]))\\p{L}`, 'iu');
/** `none of them`, `none of these`: a quantifier too. `none of the 5`, `none of these twenty-five`: it names the set it speaks of, and that number is read as any other. */
const NONE_OF_PRONOUN = /^\s+of\s+(?:them|these|those|it|us)(?![\p{L}\p{N}_-])/iu;
const NONE_OF_NUMBER = new RegExp(`^\\s+of\\s+(?:(?:the|these|those|its|their|his|her)\\s+)?(?:\\d|${[...NUMBER_TENS, ...NUMBER_UNITS, ...SCALE_WORDS, 'dozen'].join('|')})(?![\\p{L}])`, 'iu');
const NONE_OTHER_THAN = /^\s+other\s+than(?![\p{L}\p{N}_-])/iu;
/** Whether the `none` at a place is the number zero: in one of the closed forms and no other (`none yet`, `Status: none`, `set to none` are no number). */
const noneIsZero = (text: string, index: number, length: number, labelled: boolean): boolean => {
  const after = text.slice(index + length, index + length + 40);
  // the quantifier forms come first (`found none of the filters`, `there is none other than P`): a counted noun or `other than` after `none` makes it a quantifier whatever words stand before it
  // `none of the 5`: with exact counts it states no zero; with a count that is only labelled it is judged by the closed forms below, as an exact zero found against an estimate
  if (NONE_OF_NUMBER.test(after)) {
    if (!labelled) return false;
  } else if (NONE_OF.test(after) || NONE_OF_PRONOUN.test(after)) return labelled;
  if (NONE_OTHER_THAN.test(after)) return false;
  return NONE_AFTER_WORDS.test(text.slice(Math.max(0, index - 16), index)) || NONE_BEFORE_WORDS.test(after);
};

/** The text with the decimal digits of other scripts written as ASCII digits, and the separators of those scripts between digits as `,` and `.`, place for place; a digit that takes two places is its digit and a space, which no figure reads. */
const asciiDigitsInPlace = (text: string): string =>
  text.replace(/(?<=\p{Nd})[٫٬，．](?=\p{Nd})/gu, (separator) => DIGIT_SEPARATORS.get(separator) ?? separator).replace(/\p{Nd}/gu, (digit) => (/^\d$/u.test(digit) ? digit : digitValue(digit) + (digit.length > 1 ? ' ' : '')));

const ASTRAL_DIGIT = /(?=[\u{10000}-\u{10FFFF}])\p{Nd}/u;

/** The text with each figure of digits and the scale words after it (`5 thousand`, `4 thousand 2 hundred`, `1 and a half million`) written as the number they state. */
function foldScales(text: string): string {
  let out = '';
  let last = 0;
  for (const found of text.matchAll(NUMBER_TOKEN)) {
    if (found.index < last) continue;
    const end = found.index + found[0].length;
    const scale = scaleAfter(text.slice(end));
    if (scale === undefined) continue;
    out += text.slice(last, found.index) + scaledValue(normalise(found[0]), scale);
    last = end + scale.length;
  }
  return out + text.slice(last);
}


export { ASTRAL_DIGIT, NONE_WORD, NUMBER_TENS, NUMBER_UNITS, SPOKEN_BARE_GROUP, SPOKEN_FIGURE_IS, SPOKEN_FIGURE_VERB, SPOKEN_GROUP, SPOKEN_OTHER_ONE, SPOKEN_PARTITIVE, SPOKEN_SHARE_OF, asciiDigitsInPlace, foldScales, noneIsZero, numberWordValue, scaleAfter, scaledValue, withAsciiDigits, wordNumbersIn, writtenValuesOfLine };
