import { judgeSentences } from './judge.ts';
import { type CheckedText, type Judged, type RejectedSentence, type RemovalReason, type Sentence, REMOVAL_REASONS } from './types.ts';

const isRemovalReason = (value: unknown): value is RemovalReason => REMOVAL_REASONS.some((reason) => reason === value);

export interface JudgeInput {
  readonly sentences: readonly Sentence[];
  readonly text: CheckedText;
  /** True when the sentences are the rows of a table: a number in a cell must be in a cited line, whatever the cited elements number. */
  readonly tableRows?: boolean;
}

/** The check as a worker thread runs it: one argument, since a worker is handed one value. */
export function judgeInput(input: JudgeInput): Judged {
  return judgeSentences(input.sentences, input.text, { tableRows: input.tableRows === true });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isSentence = (value: unknown): value is Sentence => isRecord(value) && typeof value['text'] === 'string' && Array.isArray(value['cites']) && value['cites'].every((cite) => typeof cite === 'string');

const isRejected = (value: unknown): value is RejectedSentence => isRecord(value) && typeof value['text'] === 'string' && isRemovalReason(value['reason']);

/** Reads the result a worker sent back; undefined for anything that is not the result of the check. */
export function parseJudged(value: unknown): Judged | undefined {
  if (!isRecord(value) || !Array.isArray(value['kept']) || !value['kept'].every(isSentence)) return undefined;
  const { removed, rejected, keysStripped, keysRemoved, verdictFound } = value;
  if (typeof removed !== 'number' || typeof keysStripped !== 'number' || typeof keysRemoved !== 'number' || typeof verdictFound !== 'boolean') return undefined;
  if (!Array.isArray(rejected) || !rejected.every(isRejected) || rejected.length !== removed) return undefined;
  return { kept: value['kept'], removed, rejected, keysStripped, keysRemoved, verdictFound };
}
