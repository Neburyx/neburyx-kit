import { withoutKeys } from './keys.ts';
import type { CheckedText, Judged, RejectedSentence, RemovalReason, Sentence } from './types.ts';

/** The longest sentence that is checked, in characters: several checks take time that grows faster than the length. */
const LONGEST_SENTENCE = 4000;

const citationsHold = (sentence: Sentence, checked: CheckedText): boolean => sentence.cites.length > 0 && sentence.cites.every((cite) => checked.keys.has(cite));

/** Keeps the sentences that cite keys the text holds, with the keys of the elements taken out of their text; counts each removed sentence once. */
export function judgeSentences(sentences: readonly Sentence[], checked: CheckedText): Judged {
  const kept: Sentence[] = [];
  const rejected: RejectedSentence[] = [];
  let keysStripped = 0;
  let keysRemoved = 0;
  const remove = (original: Sentence, reason: RemovalReason): void => {
    rejected.push({ text: original.text, reason });
  };
  for (const original of sentences) {
    if (original.text.length > LONGEST_SENTENCE) {
      remove(original, 'citation');
      continue;
    }
    const clean = withoutKeys(original.text, checked);
    if (clean === undefined) {
      keysRemoved += 1;
      remove(original, 'key');
      continue;
    }
    const sentence = clean.stripped ? { ...original, text: clean.text } : original;
    if (!citationsHold(sentence, checked)) {
      remove(original, 'citation');
      continue;
    }
    kept.push(sentence);
    if (clean.stripped) keysStripped += 1;
  }
  return { kept, removed: rejected.length, rejected, keysStripped, keysRemoved, verdictFound: false };
}
