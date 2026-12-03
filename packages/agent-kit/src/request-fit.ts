import './framework-guard-load.ts';
import { ToolMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';

/** What stands in a request for an earlier read result that the newest one repeats line for line, in a request that would not fit with both. */
export const SUPERSEDED_TEXT = 'The lines of this result are repeated in full in a later result below.';

export const nameOf = (entry: unknown): string => (typeof entry === 'object' && entry !== null && 'name' in entry && typeof entry.name === 'string' ? entry.name : '');

/** A tool as the provider is sent it: its name, description and the schema of its input. */
export function toolText(entry: unknown): string {
  if (typeof entry !== 'object' || entry === null) return '';
  const description = 'description' in entry && typeof entry.description === 'string' ? entry.description : '';
  try {
    return `${nameOf(entry)} ${description} ${JSON.stringify('schema' in entry ? entry.schema : {})}`;
  } catch {
    // a schema that cannot be written out is counted by its name and description only
    return `${nameOf(entry)} ${description}`;
  }
}

export const textOf = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content));

const callsOf = (message: BaseMessage): { name: string }[] => (message.type === 'ai' && 'tool_calls' in message && Array.isArray(message.tool_calls) ? message.tool_calls : []);

/** The messages without their newest group of reads (the last reply that called tools, and what follows it); undefined when one group is left or when the newest holds the final tool, an answer, which is never dropped. */
export function withoutNewestRead(messages: readonly BaseMessage[], finalTool: string): BaseMessage[] | undefined {
  const groups = messages.flatMap((message, index) => (callsOf(message).length > 0 ? [index] : []));
  const last = groups.at(-1);
  const newest = last === undefined ? undefined : messages[last];
  if (groups.length < 2 || last === undefined || newest === undefined) return undefined;
  return callsOf(newest).some((call) => call.name === finalTool) ? undefined : messages.slice(0, last);
}

export interface SupersededResult {
  readonly messages: readonly BaseMessage[];
  /** The IDs of the calls whose results were replaced. */
  readonly replaced: readonly string[];
}

/**
 * The messages with every earlier read result replaced by a note, when each of its lines stands, whole and unchanged, in the newest read result. Nothing the model could cite leaves the request. The same array when
 * there is nothing to replace.
 */
export function withoutSupersededResults(messages: readonly BaseMessage[], finalTool: string): SupersededResult {
  const isRead = (message: BaseMessage): message is ToolMessage => message.type === 'tool' && message.name !== finalTool && typeof message.content === 'string';
  const newest = messages.findLast(isRead);
  if (newest === undefined) return { messages, replaced: [] };
  const held = new Set(textOf(newest.content).split('\n'));
  const replaced: string[] = [];
  const out = messages.map((message) => {
    if (message === newest || !isRead(message)) return message;
    const text = textOf(message.content);
    if (text.length <= SUPERSEDED_TEXT.length || !text.split('\n').every((line) => line === '' || held.has(line))) return message;
    replaced.push(message.tool_call_id);
    return new ToolMessage({ content: SUPERSEDED_TEXT, tool_call_id: message.tool_call_id, ...(message.name === undefined ? {} : { name: message.name }) });
  });
  return replaced.length === 0 ? { messages, replaced } : { messages: out, replaced };
}

export interface FitInput<T> {
  readonly messages: readonly BaseMessage[];
  /** The tools sent when nothing has to give way. */
  readonly tools: readonly T[];
  /** The tools sent when only the final tool is offered. */
  readonly finalOnly: readonly T[];
  readonly finalTool: string;
  /** Whether a request of these messages and tools is accepted by the host. */
  readonly fits: (messages: readonly BaseMessage[], tools: readonly T[]) => boolean;
  /** The reads run so far. */
  readonly readsRun: number;
  /** The reads run when each earlier model call started. */
  readonly startRan: readonly number[];
}

export type FitResult<T> =
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'fits';
      readonly messages: readonly BaseMessage[];
      readonly tools: readonly T[];
      /** The IDs of the results a note replaced. */
      readonly replaced: readonly string[];
      /** Set when the request had to give up its newest reads: the number of reads that stay. */
      readonly keptReads?: number;
      /** Whether only the final tool is offered from here on. */
      readonly finalOnly: boolean;
    };

/**
 * Finds the least that has to give way for a request to fit: first the text of results the newest one repeats, with every tool; then the final tool only, then the newest reads one at a time until it fits. With no read left to
 * drop, or the newest group an answer, the request is refused.
 */
export function fitRequest<T>(input: FitInput<T>): FitResult<T> {
  const { messages, tools, finalTool } = input;
  if (input.fits(messages, tools)) return { kind: 'fits', messages, tools, replaced: [], finalOnly: false };
  let candidate = withoutSupersededResults(messages, finalTool);
  if (candidate.replaced.length > 0 && input.fits(candidate.messages, tools)) return { kind: 'fits', messages: [...candidate.messages], tools, replaced: candidate.replaced, finalOnly: false };
  let kept: BaseMessage[] = [...messages];
  let groupsLeftOut = 0;
  let keep = input.readsRun;
  while (!input.fits(candidate.messages, input.finalOnly)) {
    const cut = withoutNewestRead(kept, finalTool);
    if (cut === undefined) return { kind: 'refused' };
    kept = cut;
    // the reads that stay are those that ran before the model call that made the oldest reply left out
    keep = input.startRan[input.startRan.length - 1 - groupsLeftOut] ?? keep;
    groupsLeftOut += 1;
    candidate = withoutSupersededResults(kept, finalTool);
  }
  const sent = candidate.messages === messages ? messages : [...candidate.messages];
  return { kind: 'fits', messages: sent, tools: input.finalOnly, replaced: candidate.replaced, finalOnly: true, ...(keep < input.readsRun ? { keptReads: keep } : {}) };
}
