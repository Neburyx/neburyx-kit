import { type RemovalReason, type Sentence } from './types.ts';

/** A sentence that opens on what is left of a set an earlier sentence spoke of (`the other four`, `the rest`, `the remaining`), with no set of its own to rest on. */
const LEFT_OF_A_SET = /^\s*(?:(?:all|both|of)\s+)?(?:the\s+)?(?:other|others|rest|remaining|remainder)(?![\p{L}\p{N}_-])/iu;

/** The reason the sentence before this one was removed, when this one says what is left of a set that sentence spoke of (it cites an element that sentence cites): it is removed with it, since its set is no longer in the answer. */
export function dependsOnRemoved(sentence: Sentence, previous: { readonly cites: ReadonlySet<string>; readonly reason: RemovalReason } | undefined): RemovalReason | undefined {
  if (previous === undefined || !LEFT_OF_A_SET.test(sentence.text) || !sentence.cites.some((key) => previous.cites.has(key))) return undefined;
  return previous.reason === 'verdict' || previous.reason === 'key' ? 'citation' : previous.reason;
}
