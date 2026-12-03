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

  constructor(caseName: string, detail: string) {
    super(`case ${JSON.stringify(caseName)}: ${detail}`);
    this.name = 'StatementCheckCaseError';
    this.caseName = caseName;
  }
}

/** Runs the cases of a check and throws at the first that is not met, naming it; no test framework is needed. Returns the number of cases run. */
export function runStatementCheckCases(check: StatementCheck, cases: readonly StatementCheckCase[]): number {
  for (const each of cases) {
    const judged = judgeSentences([each.sentence], each.checked, { statementChecks: [check] });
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

function sameExceptRefusals(name: string, base: Judged, withCheck: Judged, check: StatementCheck, refusedAny: boolean): void {
  if (!refusedAny) {
    if (JSON.stringify(base) !== JSON.stringify(withCheck)) throw new StatementCheckCaseError(name, 'a check that refuses nothing must leave the result unchanged');
    return;
  }
  const wrongText = withCheck.rejected.find((each, index) => index >= base.rejected.length && each.text !== 'Ledger A is listed.');
  if (wrongText !== undefined) throw new StatementCheckCaseError(name, 'a refused sentence is listed with the text that was submitted');
  if (withCheck.rejected.length !== base.rejected.length + 1 || withCheck.removed !== withCheck.rejected.length) throw new StatementCheckCaseError(name, 'a refusal removes the sentence once and counts it once');
  if (withCheck.rejected[withCheck.rejected.length - 1]?.reason !== check.reason) throw new StatementCheckCaseError(name, 'a refusal carries the reason of the check');
}

/** Runs the contract cases the package ships against a check: it is never run for a sentence the built-in checks removed; one that refuses nothing changes nothing; one that refuses leaves the fields a refusal must. Throws at the first case it breaks, naming it. Returns the number of cases run. */
export function runStatementCheckContract(check: StatementCheck): number {
  let ran = 0;
  for (const [name, sentence, builtIn] of CONTRACT_SENTENCES) {
    ran += 1;
    const base = judgeSentences([sentence], TEXT);
    let calls = 0;
    let refusedAny = false;
    const watched: StatementCheck = {
      name: check.name,
      reason: check.reason,
      refuses: (seen, checked) => {
        calls += 1;
        const refused = check.refuses(seen, checked);
        refusedAny = refusedAny || refused;
        return refused;
      },
    };
    const withCheck = judgeSentences([sentence], TEXT, { statementChecks: [watched] });
    if (builtIn !== undefined) {
      if (calls !== 0) throw new StatementCheckCaseError(name, 'the check was run for a sentence the built-in checks had removed');
      if (JSON.stringify(base) !== JSON.stringify(withCheck) || base.rejected[0]?.reason !== builtIn) throw new StatementCheckCaseError(name, 'a sentence the built-in checks removed stays removed for the same reason');
    } else {
      if (calls !== 1) throw new StatementCheckCaseError(name, 'the check is run once for a sentence the built-in checks kept');
      sameExceptRefusals(name, base, withCheck, check, refusedAny);
    }
  }
  return ran;
}
