export type Verdict = 'allowed' | 'listed' | 'weak' | 'copyleft' | 'invalid';

export const ALLOWED_LICENCES: ReadonlySet<string> = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BlueOak-1.0.0', '0BSD']);
export const WEAK_COPYLEFT_LICENCE = 'MPL-2.0';
/** A public-domain dedication, allowed only for the exact package versions the exceptions file lists. */
export const LISTED_LICENCE = 'Unlicense';
const COPYLEFT_IDENTIFIERS: ReadonlySet<string> = new Set([
  'GPL-1.0-only', 'GPL-1.0-or-later', 'GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later',
  'LGPL-2.0-only', 'LGPL-2.0-or-later', 'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later',
  'AGPL-1.0-only', 'AGPL-1.0-or-later', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'SSPL-1.0',
  'GPL-1.0', 'GPL-1.0+', 'GPL-2.0', 'GPL-2.0+', 'GPL-3.0', 'GPL-3.0+',
  'LGPL-2.0', 'LGPL-2.0+', 'LGPL-2.1', 'LGPL-2.1+', 'LGPL-3.0', 'LGPL-3.0+', 'AGPL-1.0', 'AGPL-3.0', 'AGPL-3.0+',
]);
const ALLOWED_LOWER: ReadonlySet<string> = new Set([...ALLOWED_LICENCES].map((identifier) => identifier.toLowerCase()));
const COPYLEFT_LOWER: ReadonlySet<string> = new Set([...COPYLEFT_IDENTIFIERS].map((identifier) => identifier.toLowerCase()));
const RANK: Readonly<Record<Verdict, number>> = { allowed: 0, listed: 1, weak: 2, copyleft: 3, invalid: 4 };
const TOKEN = /\s*(\(|\)|[A-Za-z0-9.+-]+)/y;

export interface Evaluation {
  readonly verdict: Verdict;
  readonly reason: string;
}

class ExpressionError extends Error {}

function leafVerdict(identifier: string): Evaluation {
  const known = identifier.toLowerCase();
  if (ALLOWED_LOWER.has(known)) return { verdict: 'allowed', reason: identifier };
  if (known === WEAK_COPYLEFT_LICENCE.toLowerCase()) return { verdict: 'weak', reason: identifier };
  if (known === LISTED_LICENCE.toLowerCase()) return { verdict: 'listed', reason: identifier };
  if (COPYLEFT_LOWER.has(known)) return { verdict: 'copyleft', reason: identifier };
  return { verdict: 'invalid', reason: `${identifier} is not a licence the allowed list knows` };
}

function worse(first: Evaluation, second: Evaluation): Evaluation {
  return RANK[first.verdict] >= RANK[second.verdict] ? first : second;
}

function better(first: Evaluation, second: Evaluation): Evaluation {
  return RANK[first.verdict] <= RANK[second.verdict] ? first : second;
}

function tokenise(expression: string): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  let position = 0;
  while (position < expression.length) {
    TOKEN.lastIndex = position;
    const match = TOKEN.exec(expression);
    if (match?.[1] === undefined) {
      if (expression.slice(position).trim() === '') break;
      throw new ExpressionError(`the expression holds a character the allowed list does not read: ${expression.slice(position).trim().slice(0, 1)}`);
    }
    tokens.push(match[1]);
    position = TOKEN.lastIndex;
  }
  return tokens;
}

class Parser {
  private readonly tokens: readonly string[];
  private position = 0;
  private invalidReason: string | undefined;

  constructor(tokens: readonly string[]) {
    this.tokens = tokens;
  }

  parse(): Evaluation {
    const result = this.parseOr();
    if (this.position < this.tokens.length) throw new ExpressionError('the expression is unbalanced or has a stray token');
    return this.invalidReason === undefined ? result : { verdict: 'invalid', reason: this.invalidReason };
  }

  private noteInvalid(evaluation: Evaluation): Evaluation {
    if (evaluation.verdict === 'invalid') this.invalidReason ??= evaluation.reason;
    return evaluation;
  }

  private parseOr(): Evaluation {
    let result = this.parseAnd();
    while (this.tokens[this.position] === 'OR') {
      this.position += 1;
      result = better(result, this.parseAnd());
    }
    return result;
  }

  private parseAnd(): Evaluation {
    let result = this.parseFactor();
    while (this.tokens[this.position] === 'AND') {
      this.position += 1;
      result = worse(result, this.parseFactor());
    }
    return result;
  }

  private parseFactor(): Evaluation {
    const token = this.tokens[this.position];
    if (token === undefined) throw new ExpressionError('the expression ends where a licence was expected');
    this.position += 1;
    if (token === '(') {
      const inner = this.parseOr();
      if (this.tokens[this.position] !== ')') throw new ExpressionError('the expression has an unclosed parenthesis');
      this.position += 1;
      return inner;
    }
    if (token === ')' || token === 'OR' || token === 'AND' || token === 'WITH') throw new ExpressionError(`the expression has ${token} where a licence was expected`);
    if (this.tokens[this.position] === 'WITH') {
      this.position += 2;
      return this.noteInvalid({ verdict: 'invalid', reason: `${token} WITH an exception clause is not on the allowed list` });
    }
    return this.noteInvalid(leafVerdict(token));
  }
}

export function evaluateLicence(expression: string): Evaluation {
  if (expression === 'UNLICENSED' || expression.startsWith('SEE LICENSE')) return { verdict: 'invalid', reason: `${expression} names no licence` };
  try {
    return new Parser(tokenise(expression)).parse();
  } catch (error) {
    if (error instanceof ExpressionError) return { verdict: 'invalid', reason: error.message };
    throw error;
  }
}
