import { type CheckedText, type Sentence } from './types.ts';
import { absenceHolds } from './absence.ts';
import { readDescribedHolds, universalHolds } from './universal.ts';
import { possessivesAreLinked } from './possessives.ts';
import { comparedElementsHold } from './compared.ts';
import { rankingHolds } from './ranking.ts';
import { rangeHolds } from './range.ts';
import { gapStatementsHold } from './gap.ts';
import { comparisonStatementsHold } from './differ-same-share.ts';
import { pairwiseHolds } from './pairwise.ts';

/** Whether the statements a sentence makes about absence, about all of a set and about what a read returned are backed by the lines it cites. */
export const statementsAreBacked = (sentence: Sentence, assembled: CheckedText): boolean =>
  absenceHolds(sentence, assembled) && universalHolds(sentence, assembled) && readDescribedHolds(sentence, assembled) && possessivesAreLinked(sentence, assembled);

export function comparisonHolds(sentence: Sentence, assembled: CheckedText): boolean {
  return pairwiseHolds(sentence, assembled) && comparedElementsHold(sentence, assembled) && rankingHolds(sentence, assembled) && rangeHolds(sentence, assembled) && gapStatementsHold(sentence, assembled) && comparisonStatementsHold(sentence, assembled) && statementsAreBacked(sentence, assembled);
}
