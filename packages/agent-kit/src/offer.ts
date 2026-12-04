import type { ZodObject, ZodRawShape } from 'zod';

/** A tool the model is offered: the name it asks for, what it reads, and the schema its arguments must fit. */
export interface ToolOffer {
  readonly name: string;
  readonly description: string;
  readonly schema: ZodObject<ZodRawShape>;
}

/** What the model asked for: the call's ID, the offered name and arguments that fit the offer's schema. */
export interface ToolRequest {
  readonly callId: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** What a dispatch or the host's limits may do to the turn, and what the turn tells back. */
export interface AgentControl {
  /** Ends the turn before the next model call. */
  stop: boolean;
  /** The model calls made so far, kept up to date by the loop. */
  calls: number;
  /** Model calls made on the turn's behalf outside the loop: they count against the call limit. */
  extra: number;
  /** Set by a dispatch: from the next model call on only the final tool is offered and run. */
  answerOnly: boolean;
  /** Set by the checked answer tool when the host's check accepted an answer. */
  answered: boolean;
}

/**
 * The host's answer to a tool request: the text the model reads. An error it throws ends the turn and is thrown from `runAgent` as it was; the model never reads it.
 */
export type ToolDispatch = (request: ToolRequest, control: AgentControl) => Promise<string>;

/** Why the loop refused a call without asking the host's dispatch. */
export type RefusalReason = 'unknown-tool' | 'invalid-arguments' | 'reserved-for-answer' | 'tool-limit' | 'turn-stopped';

/**
 * A call the loop refused before the host's dispatch: the call's ID (the framework's, or one the loop makes when it gave none, never the name), why, and the name only when it is one of the offered names.
 * It carries no argument, no value and no error text, and a name the model made up is never passed on.
 */
export interface ToolRefusal {
  readonly callId: string;
  readonly reason: RefusalReason;
  readonly name?: string;
}
