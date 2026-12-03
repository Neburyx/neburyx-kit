import { sentenceCitationsSchema } from '@neburyx-kit/contracts';
import { judgeSentences, removalNoteOf, checkedTextOf, sentenceOf, type Sentence } from '@neburyx-kit/grounded-answers';
import { createCheckedAnswer, type AnswerCheck, type CheckedAnswer, type ToolOffer } from '@neburyx-kit/agent-kit';
import { z } from 'zod';
import type { Evidence } from './evidence.ts';

export const ANSWER_TOOL = 'answer';
export const REFUSED_EVIDENCE_REPLY = 'The answer could not be checked against what was read. Read again and answer again.';
export const NOTHING_KEPT_REPLY = 'No sentence of the answer is backed by what was read. Answer again with sentences that cite what you read.';

const answerSchema = z.object({
  sentences: z.array(z.object({ text: z.string(), citations: z.array(z.unknown()) })).min(1),
});

/** The final tool the model is offered: sentences, each with the citations of the lines it rests on. */
export const answerOffer: ToolOffer = {
  name: ANSWER_TOOL,
  description: 'Gives the answer as sentences. Each sentence cites the lines it rests on: an element citation holds the reference of the entity on a line, a coverage citation holds the key of a coverage line, and a read citation holds the key of a read line.',
  schema: answerSchema,
};

export interface Answer {
  readonly sentences: readonly Sentence[];
}

/**
 * The checked answer of the host: it builds the checked text from exactly what the model was sent, resolves each sentence's citations to line keys and keeps only the sentences the engine finds backed.
 * An answer is held only when at least one sentence is kept; the model reads the engine's fixed note for what was removed.
 */
export function createAnswer(evidence: Evidence): CheckedAnswer<Answer> {
  return createCheckedAnswer(async (args): Promise<AnswerCheck<Answer>> => {
    const parsed = answerSchema.safeParse(args);
    if (!parsed.success) return { accepted: false, reply: NOTHING_KEPT_REPLY };
    const sent = evidence.evidence();
    const text = checkedTextOf(sent);
    if (!text.ok) return { accepted: false, reply: REFUSED_EVIDENCE_REPLY };
    const reads = (sent.reads ?? []).map((read) => read.record);
    const sentences: Sentence[] = [];
    for (const written of parsed.data.sentences) {
      const citations = sentenceCitationsSchema.safeParse({ citations: written.citations, reads });
      const sentence = citations.success ? sentenceOf(written.text, citations.data, sent) : undefined;
      sentences.push(sentence?.ok === true ? sentence.value : { text: written.text, cites: [] });
    }
    const judged = judgeSentences(sentences, text.value, { statementChecks: [] });
    if (judged.kept.length === 0) return { accepted: false, reply: judged.rejected.length === 0 ? NOTHING_KEPT_REPLY : removalNoteOf(judged.rejected) };
    return { accepted: true, value: { sentences: judged.kept } };
  });
}
