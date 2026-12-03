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

function judgedBy(caseName: string, sentences: readonly Sentence[], checked: CheckedText, checks: readonly StatementCheck[]): Judged {
  try {
    return judgeSentences(sentences, checked, { statementChecks: checks });
  } catch (cause) {
    throw new StatementCheckCaseError(caseName, 'the judgement threw', { cause });
  }
}

/** Runs the cases of a check and throws at the first that is not met, naming it; no test framework is needed. Returns the number of cases run. */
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
  text: 'n1: Basket A (id a1)\nn2: Basket B (id b2)',
  keys: new Map([['n1', 'entity'], ['n2', 'entity']]),
  lines: new Map([['n1', 'Basket A (id a1)'], ['n2', 'Basket B (id b2)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
};

/** The sentences the shipped contract cases judge: the first is kept by the built-in checks, the others are removed by them for the reason in the second field. */
const CONTRACT_SENTENCES: readonly (readonly [name: string, sentence: Sentence, builtIn: RemovalReason | undefined])[] = [
  ['a sentence the built-in checks keep', { text: 'Basket A is listed.', cites: ['n1'] }, undefined],
  ['a sentence with a key that was not sent', { text: 'Basket A is listed.', cites: ['n9'] }, 'citation'],
  ['a sentence with a number that is on no cited line', { text: 'Basket A has 7311 rows.', cites: ['n1'] }, 'number'],
  ['a sentence that states a verdict', { text: 'Basket B is guilty.', cites: ['n2'] }, 'verdict'],
  ['a sentence that writes a key where a name stands', { text: 'n1 describes value sent to n2.', cites: ['n1'] }, 'key'],
];

const inherited = (reason: RemovalReason): RemovalReason => (reason === 'verdict' || reason === 'key' ? 'citation' : reason);

const CONTRACT_PAIRS: readonly (readonly [name: string, sentences: readonly Sentence[]])[] = [
  ['a sentence with a key stripped from its text', [{ text: 'Basket A is listed (n1).', cites: ['n1'] }]],
  ['a sentence and the sentence that rests on what is left of its set', [{ text: 'Basket A is listed.', cites: ['n1'] }, { text: 'The rest are listed too.', cites: ['n1'] }]],
  ['two sentences the built-in checks keep', [{ text: 'Basket A is listed.', cites: ['n1'] }, { text: 'Basket B is listed.', cites: ['n2'] }]],
];

const reasonIn = (judged: Judged, text: string): RemovalReason | 'kept' => judged.rejected.find((each) => each.text === text)?.reason ?? 'kept';

const CONTRACT_CASES: readonly (readonly [name: string, sentences: readonly Sentence[]])[] = [
  ...CONTRACT_SENTENCES.map(([name, sentence]): readonly [string, readonly Sentence[]] => [name, [sentence]]),
  ...CONTRACT_PAIRS,
];

/** Judges a case with the check recorded, and compares the whole result with what the recorded calls and returns require: the check runs once for each sentence that reaches it and for no other, a sentence it refuses is removed once with its reason, one it accepts is as it was without the check, and the counters follow. */
function runContractCase(name: string, sentences: readonly Sentence[], check: StatementCheck): void {
  const fail = (detail: string): never => {
    throw new StatementCheckCaseError(name, detail);
  };
  const base = judgedBy(name, sentences, TEXT, []);
  const calls: boolean[] = [];
  const watched: StatementCheck = { name: check.name, reason: check.reason, refuses: (each, checked) => {
    const refused = check.refuses(each, checked);
    calls.push(refused);
    return refused;
  } };
  const withCheck = judgedBy(name, sentences, TEXT, [watched]);
  let call = 0;
  let before: RemovalReason | 'kept' = 'kept';
  let refusedByCheck = 0;
  sentences.forEach((sentence) => {
    const built = reasonIn(base, sentence.text);
    let expected: RemovalReason | 'kept';
    if (built !== 'kept') expected = built;
    else if (/^The rest/u.test(sentence.text) && before !== 'kept') expected = inherited(before);
    else {
      const refused = calls[call];
      call += 1;
      if (refused === undefined) return fail('the check was not run for a sentence that reached it');
      expected = refused ? check.reason : 'kept';
      if (refused) refusedByCheck += 1;
    }
    if (reasonIn(withCheck, sentence.text) !== expected) fail(`the sentence ${JSON.stringify(sentence.text)} should be ${expected === 'kept' ? 'kept' : `removed for ${expected}`}`);
    before = expected;
  });
  if (call !== calls.length) fail('the check was run for a sentence the built-in checks or the dependence check had removed');
  if (withCheck.removed !== withCheck.rejected.length || withCheck.kept.length + withCheck.removed !== sentences.length) fail('each sentence is kept or removed, and each removal is counted once');
  if (withCheck.keysStripped !== withCheck.kept.filter((each) => !sentences.some((original) => original.text === each.text)).length) fail('only a kept sentence counts a stripped key');
  if (withCheck.keysRemoved !== base.keysRemoved + (check.reason === 'key' ? refusedByCheck : 0)) fail('a refusal with the reason key counts a removed key, and no other does');
  if (withCheck.verdictFound !== (base.verdictFound || (check.reason === 'verdict' && refusedByCheck > 0))) fail('a refusal with the reason verdict sets verdictFound, and no other does');
  if (refusedByCheck === 0 && JSON.stringify(base) !== JSON.stringify(withCheck)) fail('a check that refuses nothing must leave the result unchanged');
}

/** Runs the contract cases the package ships against a check, comparing each result with what the check returned. Throws at the first case it breaks, naming it, with the error of the check as its cause when the check threw. Returns the number of cases run. */
export function runStatementCheckContract(check: StatementCheck): number {
  for (const [name, sentences] of CONTRACT_CASES) runContractCase(name, sentences, check);
  return CONTRACT_CASES.length;
}
