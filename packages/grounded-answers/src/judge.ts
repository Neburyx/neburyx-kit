import { comparisonHolds, statementsAreBacked } from './comparison.ts';
import { comparedElementsHold } from './compared.ts';
import { countScopesHold } from './count-scope.ts';
import { pairwiseHolds } from './pairwise.ts';
import { comparisonStatementsHold } from './differ-same-share.ts';
import { gapStatementsHold } from './gap.ts';
import { withoutKeys } from './keys.ts';
import { namesHold, namesScopeOf } from './names.ts';
import { breaksCountRule, numbersHold } from './numbers.ts';
import { rangeHolds } from './range.ts';
import { remainderStatementsOf, type RemainderStatements } from './remainder-statement.ts';
import { rankingHolds } from './ranking.ts';
import { dependsOnRemoved } from './remainder.ts';
import type { CheckedText, Judged, RejectedSentence, RemovalReason, Sentence } from './types.ts';
import { assertStatementChecks, firstRefusal, type StatementCheck } from './statement-check.ts';
import { holdsVerdict } from './verdict.ts';

/** The longest sentence that is checked, in characters: several checks take time that grows faster than the length. */
export const LONGEST_SENTENCE = 4000;

export const citationsHold = (sentence: Sentence, checked: CheckedText): boolean => sentence.cites.length > 0 && sentence.cites.every((cite) => checked.keys.has(cite));

export interface JudgeOptions {
  /** True when the sentences are the rows of a table: a number must be on a cited line, whatever the cited elements number, and words for numbers are not read. */
  readonly tableRows?: boolean;
  /** Checks added to the built-in ones, run in this order for a sentence they kept; each can only remove. */
  readonly statementChecks?: readonly StatementCheck[];
}

function removalReasonOf(sentence: Sentence, assembled: CheckedText, countElements: boolean, statements: RemainderStatements): RemovalReason {
  if (!citationsHold(sentence, assembled)) return 'citation';
  if (!statements.holds || !countScopesHold(sentence, assembled)) return 'count';
  if (!numbersHold(statements.sentence, assembled, countElements)) return breaksCountRule(statements.sentence, assembled) ? 'count' : 'number';
  if (!comparedElementsHold(sentence, assembled) || !rankingHolds(sentence, assembled) || !rangeHolds(sentence, assembled) || !gapStatementsHold(sentence, assembled) || !comparisonStatementsHold(sentence, assembled) || !pairwiseHolds(sentence, assembled)) return 'comparison';
  if (!statementsAreBacked(sentence, assembled)) return 'citation';
  return 'name';
}

/** Keeps the sentences that cite only keys the text holds, state no verdict, hold only numbers the cited lines back and only the names, ids and quoted texts the text holds, and make no statement (a ranking, a comparison, an absence) the cited lines do not back. A key written in parentheses or brackets is taken out of a kept sentence; each removed sentence is counted once and given the reason of the first check it fails. */
export function judgeSentences(sentences: readonly Sentence[], input: CheckedText, options: JudgeOptions = {}): Judged {
  const added = options.statementChecks ?? [];
  assertStatementChecks(added);
  const assembled = options.tableRows === true ? { ...input, readWordNumbers: false } : input;
  const kept: Sentence[] = [];
  const rejected: RejectedSentence[] = [];
  let verdictFound = false;
  let keysStripped = 0;
  let keysRemoved = 0;
  let previous: { readonly cites: ReadonlySet<string>; readonly reason: RemovalReason } | undefined;
  const remove = (original: Sentence, reason: RemovalReason): void => {
    rejected.push({ text: original.text, reason });
    previous = { cites: new Set(original.cites), reason };
  };
  for (const original of sentences) {
    if (original.text.length > LONGEST_SENTENCE) {
      remove(original, 'citation');
      continue;
    }
    if (holdsVerdict(original, assembled)) {
      verdictFound = true;
      remove(original, 'verdict');
      continue;
    }
    const clean = withoutKeys(original.text, assembled);
    if (clean === undefined) {
      keysRemoved += 1;
      remove(original, 'key');
      continue;
    }
    const sentence = clean.stripped ? { ...original, text: clean.text } : original;
    const statements = options.tableRows === true ? { holds: true, sentence } : remainderStatementsOf(sentence, assembled);
    const failing = !citationsHold(sentence, assembled) || !statements.holds || !countScopesHold(sentence, assembled) || !numbersHold(statements.sentence, assembled, options.tableRows !== true) || !comparisonHolds(sentence, assembled) || !namesHold(statements.sentence, namesScopeOf(sentence, assembled));
    const dependent = failing ? undefined : dependsOnRemoved(sentence, previous);
    if (failing || dependent !== undefined) {
      remove(original, dependent ?? removalReasonOf(sentence, assembled, options.tableRows !== true, statements));
    } else {
      const refusal = firstRefusal(added, sentence, assembled);
      if (refusal !== undefined) {
        if (refusal === 'key') keysRemoved += 1;
        if (refusal === 'verdict') verdictFound = true;
        remove(original, refusal);
        continue;
      }
      kept.push(sentence);
      previous = undefined;
      if (clean.stripped) keysStripped += 1;
    }
  }
  return { kept, removed: rejected.length, rejected, verdictFound, keysStripped, keysRemoved };
}
