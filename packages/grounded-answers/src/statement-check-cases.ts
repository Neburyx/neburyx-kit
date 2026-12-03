import { judgeSentences } from './judge.ts';
import type { StatementCheck } from './statement-check.ts';
import type { CheckedText, Judged, RemovalReason, Sentence } from './types.ts';

/** One case of a statement check: a sentence, the text it is checked against and what the judgement must be when only this check is added. */
export interface StatementCheckCase {
  readonly name: string;
  readonly sentence: Sentence;
  readonly checked: CheckedText;
  readonly expected: { readonly verdict: 'kept' } | { readonly verdict: 'removed'; readonly reason: RemovalReason };
}

/** A case a check did not meet, with the name of the case. */
export class StatementCheckCaseError extends Error {
  readonly caseName: string;

  constructor(caseName: string, detail: string, options?: { readonly cause?: unknown }) {
    super(`case ${JSON.stringify(caseName)}: ${detail}`, options);
    this.name = 'StatementCheckCaseError';
    this.caseName = caseName;
  }
}

/** Runs the cases of a check and throws at the first that is not met, naming it; no test framework is needed. Returns the number of cases run. */
function judgedBy(caseName: string, sentences: readonly Sentence[], checked: CheckedText, checks: readonly StatementCheck[]): Judged {
  try {
    return judgeSentences(sentences, checked, { statementChecks: checks });
  } catch (cause) {
    throw new StatementCheckCaseError(caseName, 'the judgement threw', { cause });
  }
}

export function runStatementCheckCases(check: StatementCheck, cases: readonly StatementCheckCase[]): number {
  for (const each of cases) {
    const judged = judgedBy(each.name, [each.sentence], each.checked, [check]);
    if (each.expected.verdict === 'kept') {
      if (judged.removed !== 0 || judged.kept.length !== 1) throw new StatementCheckCaseError(each.name, `expected the sentence kept, got it removed for ${judged.rejected[0]?.reason ?? 'no reason'}`);
    } else {
      const reason = judged.rejected[0]?.reason;
      if (judged.removed !== 1 || judged.kept.length !== 0) throw new StatementCheckCaseError(each.name, `expected the sentence removed for ${each.expected.reason}, got it kept`);
      if (reason !== each.expected.reason) throw new StatementCheckCaseError(each.name, `expected the reason ${each.expected.reason}, got ${reason ?? 'none'}`);
    }
  }
  return cases.length;
}

/** A check that refuses a sentence longer than a length the host sets: the package's own sample of a statement check. */
export const lengthLimitCheck = (limit: number): StatementCheck => ({ name: 'length-limit', reason: 'citation', refuses: (sentence) => sentence.text.length > limit });

const TEXT: CheckedText = {
  text: 'n1: Ledger A (id a1)\nn2: Ledger B (id b2)',
  keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
  lines: new Map([['n1', 'Ledger A (id a1)'], ['n2', 'Ledger B (id b2)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};

/** The sentences the shipped contract cases judge: the first is kept by the built-in checks, the others are removed by them for the reason in the second field. */
const CONTRACT_SENTENCES: readonly (readonly [name: string, sentence: Sentence, builtIn: RemovalReason | undefined])[] = [
  ['a sentence the built-in checks keep', { text: 'Ledger A is listed.', cites: ['n1'] }, undefined],
  ['a sentence with a key that was not sent', { text: 'Ledger A is listed.', cites: ['n9'] }, 'citation'],
  ['a sentence with a number that is on no cited line', { text: 'Ledger A has 7311 rows.', cites: ['n1'] }, 'number'],
  ['a sentence that states a verdict', { text: 'Ledger B is guilty.', cites: ['n2'] }, 'verdict'],
  ['a sentence that writes a key that was not sent', { text: 'n1 describes value sent to n2.', cites: ['n1'] }, 'key'],
];

const inherited = (reason: RemovalReason): RemovalReason => (reason === 'verdict' || reason === 'key' ? 'citation' : reason);

const CONTRACT_PAIRS: readonly (readonly [name: string, sentences: readonly Sentence[]])[] = [
  ['a sentence with a key stripped from its text', [{ text: 'Ledger A is listed (n1).', cites: ['n1'] }]],
  ['a sentence and the sentence that rests on what is left of its set', [{ text: 'Ledger A is listed.', cites: ['n1'] }, { text: 'The rest are listed too.', cites: ['n1'] }]],
  ['two sentences the built-in checks keep', [{ text: 'Ledger A is listed.', cites: ['n1'] }, { text: 'Ledger B is listed.', cites: ['n2'] }]],
];

const reasonIn = (judged: Judged, text: string): RemovalReason | 'kept' => judged.rejected.find((each) => each.text === text)?.reason ?? 'kept';

/** What refusals must leave: each newly removed sentence listed once with its submitted text and the check's reason (or, for a sentence that rests on a removed one, that reason as a citation where it was a key or a verdict), counted once, the stripped keys of kept sentences only, and the counters of the reason. */
function assertRefusalFields(name: string, sentences: readonly Sentence[], base: Judged, withCheck: Judged, check: StatementCheck): void {
  const fail = (detail: string): never => {
    throw new StatementCheckCaseError(name, detail);
  };
  let refusedByCheck = 0;
  sentences.forEach((sentence, index) => {
    const before = reasonIn(base, sentence.text);
    const after = reasonIn(withCheck, sentence.text);
    if (before !== 'kept') {
      if (after !== before) fail('a sentence the built-in checks removed stays removed for the same reason');
      return;
    }
    if (after === 'kept') return;
    const previous = sentences[index - 1];
    const resting = /^The rest/u.test(sentence.text) && previous !== undefined && reasonIn(withCheck, previous.text) !== 'kept';
    if (resting) {
      if (after !== inherited(reasonIn(withCheck, previous.text) as RemovalReason)) fail('the sentence that rests on a removed one takes its reason');
      return;
    }
    if (after !== check.reason) fail('a refusal carries the reason of the check');
    refusedByCheck += 1;
  });
  if (withCheck.removed !== withCheck.rejected.length || withCheck.kept.length + withCheck.removed !== sentences.length) fail('each sentence is kept or removed, and each removal is counted once');
  if (withCheck.keysStripped !== withCheck.kept.filter((each) => !sentences.some((original) => original.text === each.text)).length) fail('only a kept sentence counts a stripped key');
  if (withCheck.keysRemoved !== base.keysRemoved + (check.reason === 'key' ? refusedByCheck : 0)) fail('a refusal with the reason key counts a removed key, and no other does');
  if (withCheck.verdictFound !== (base.verdictFound || (check.reason === 'verdict' && refusedByCheck > 0))) fail('a refusal with the reason verdict sets verdictFound, and no other does');
}

/** Runs the contract cases the package ships against a check: it is never run for a sentence the built-in checks removed; one that refuses nothing changes nothing; one that refuses leaves the fields a refusal must. Throws at the first case it breaks, naming it, with the error of the check as its cause when the check threw. Returns the number of cases run. */
export function runStatementCheckContract(check: StatementCheck): number {
  let ran = 0;
  for (const [name, sentence, builtIn] of CONTRACT_SENTENCES) {
    ran += 1;
    const base = judgedBy(name, [sentence], TEXT, []);
    const seen: Sentence[] = [];
    const watched: StatementCheck = { name: check.name, reason: check.reason, refuses: (each, checked) => (seen.push(each), check.refuses(each, checked)) };
    const withCheck = judgedBy(name, [sentence], TEXT, [watched]);
    if (builtIn !== undefined) {
      if (seen.length !== 0) throw new StatementCheckCaseError(name, 'the check was run for a sentence the built-in checks had removed');
      if (JSON.stringify(base) !== JSON.stringify(withCheck) || base.rejected[0]?.reason !== builtIn) throw new StatementCheckCaseError(name, 'a sentence the built-in checks removed stays removed for the same reason');
    } else if (seen.length !== 1) {
      throw new StatementCheckCaseError(name, 'the check is run once for a sentence the built-in checks kept');
    } else if (withCheck.removed === 0 && JSON.stringify(base) !== JSON.stringify(withCheck)) {
      throw new StatementCheckCaseError(name, 'a check that refuses nothing must leave the result unchanged');
    } else if (withCheck.removed !== 0) {
      assertRefusalFields(name, [sentence], base, withCheck, check);
    }
  }
  for (const [name, sentences] of CONTRACT_PAIRS) {
    ran += 1;
    const base = judgedBy(name, sentences, TEXT, []);
    const withCheck = judgedBy(name, sentences, TEXT, [check]);
    if (withCheck.removed === base.removed) {
      if (JSON.stringify(base) !== JSON.stringify(withCheck)) throw new StatementCheckCaseError(name, 'a check that refuses nothing must leave the result unchanged');
    } else {
      assertRefusalFields(name, sentences, base, withCheck, check);
    }
  }
  return ran;
}
