import { REMOVAL_REASONS, type CheckedText, type RemovalReason, type Sentence } from './types.ts';

/**
 * A check a host adds to the built-in ones. It is trusted code of the host, a pure function of a sentence and the checked text, and it can only remove: it runs for a sentence the built-in checks
 * and the dependence check kept, and a sentence it refuses is removed with its reason. It is never run for a sentence that was removed already.
 */
export interface StatementCheck {
  readonly name: string;
  readonly reason: RemovalReason;
  /** True when the sentence is refused. The sentence is the one the built-in checks read, with the keys of its elements taken out of the text. */
  readonly refuses: (sentence: Sentence, checked: CheckedText) => boolean;
}

export type StatementCheckFault = 'empty-name' | 'duplicate-name' | 'unknown-reason' | 'threw';

/** A statement check that is not acceptable or that threw: names the check, and no judgement is returned. */
export class StatementCheckError extends Error {
  readonly check: string;
  readonly fault: StatementCheckFault;

  constructor(fault: StatementCheckFault, check: string, options?: { readonly cause?: unknown }) {
    super(`statement check ${JSON.stringify(check)}: ${fault}`, options);
    this.name = 'StatementCheckError';
    this.check = check;
    this.fault = fault;
  }
}

/** Refuses a list of checks that has an empty name, a name used twice or a reason outside the ten, before any sentence is judged. */
export function assertStatementChecks(checks: readonly StatementCheck[]): void {
  const seen = new Set<string>();
  for (const check of checks) {
    if (check.name === '') throw new StatementCheckError('empty-name', check.name);
    if (seen.has(check.name)) throw new StatementCheckError('duplicate-name', check.name);
    if (!REMOVAL_REASONS.some((reason) => reason === check.reason)) throw new StatementCheckError('unknown-reason', check.name);
    seen.add(check.name);
  }
}

/** The reason of the first check that refuses the sentence, in the order the checks were given; a check that throws stops the judgement. */
export function firstRefusal(checks: readonly StatementCheck[], sentence: Sentence, checked: CheckedText): RemovalReason | undefined {
  for (const check of checks) {
    let refused: boolean;
    try {
      refused = check.refuses(sentence, checked);
    } catch (cause) {
      throw new StatementCheckError('threw', check.name, { cause });
    }
    if (refused) return check.reason;
  }
  return undefined;
}
