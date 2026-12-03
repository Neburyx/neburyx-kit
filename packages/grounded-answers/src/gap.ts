import { words } from './lines.ts';
import { WB, WE, blankNames } from './ranking.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { namesOfElements } from './counts.ts';
import { withoutQuoted } from './absence.ts';

/**
 * The words that say how large a gap is, which no cited value shows: one list of generic English. `far more` and the like statement a gap only before `than`, since `much more is not yet retrieved` compares nothing.
 */
const GAP_DEGREE = '(?:far|much|way|vastly|significantly|substantially|considerably)';

const GAP_WORDS = new RegExp(
  `${WB}(?:by\\s+far|far\\s+and\\s+away|by\\s+a\\s+(?:wide|large|big|huge)\\s+margin|by\\s+some\\s+distance|by\\s+a\\s+long\\s+way|${GAP_DEGREE}[\\s-]+(?:larger|higher|greater|bigger|smaller|lower|later|earlier)|(?:${GAP_DEGREE}|a\\s+lot)\\s+(?:more|less|fewer)(?=[^.,;:!?]*?${WB}than${WE})|(?:far|well|way)\\s+(?:ahead|above|exceeds|exceeded)|dwarf(?:s|ed|ing)?|towers?\\s+over)${WE}`,
  'iu',
);

/** A sentence that says how far apart two things are is not verified: the cited values show an order, and no rule says what a large gap is. */
export function gapStatementsHold(sentence: Sentence, assembled: CheckedText): boolean {
  // a name is blanked only where it is written as it is: an id of one letter is not the article
  const text = blankNames(sentence.text.normalize('NFC'), namesOfElements(assembled), false);
  return !GAP_WORDS.test(withoutQuoted(text).replace(/\u201c[^\u201d]*\u201d/gu, ' '));
}
