import type { AgentControl, ToolRequest } from './offer.ts';

/** The host's verdict on the arguments of the final tool: the value to hold, or the sentence the model reads. */
export type AnswerCheck<T> = { readonly accepted: true; readonly value: T } | { readonly accepted: false; readonly reply: string };

export const ACCEPTED_TEXT = 'Checked.';
export const ALREADY_ANSWERED_TEXT = 'The answer was already given.';

export interface CheckedAnswer<T> {
  /** Answers a request for the final tool: the host routes it here from its dispatch. */
  handle(request: ToolRequest, control: AgentControl): Promise<string>;
  /** The accepted value, or `undefined` while none is held. */
  value(): T | undefined;
}

/**
 * The one way a turn produces an answer. The host's `check` receives the final tool's arguments; an accepted answer is held once, sets `control.answered` and `control.stop` and ends the loop; a refusal gives the
 * model the host's sentence and holds nothing. An error `check` throws is not caught: it ends the turn and is thrown from `runAgent`.
 */
export function createCheckedAnswer<T>(check: (args: Readonly<Record<string, unknown>>) => Promise<AnswerCheck<T>>): CheckedAnswer<T> {
  let held: { readonly value: T } | undefined;
  return {
    async handle(request, control) {
      if (held !== undefined) return ALREADY_ANSWERED_TEXT;
      const verdict = await check(request.args);
      if (!verdict.accepted) return verdict.reply;
      held = { value: verdict.value };
      control.answered = true;
      control.stop = true;
      return ACCEPTED_TEXT;
    },
    value: () => held?.value,
  };
}
