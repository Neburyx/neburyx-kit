import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { z } from 'zod';
import type { AgentControl, ToolDispatch, ToolOffer, ToolRequest } from '../src/index.ts';

export const readOffer: ToolOffer = { name: 'read_items', description: 'Reads the items.', schema: z.object({}) };
export const answerOffer: ToolOffer = { name: 'answer', description: 'Gives the answer.', schema: z.object({ text: z.string() }) };
export const controlOf = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
export const baseOptions = (control: AgentControl) => ({ system: 'rules', user: 'question', control, maxCalls: 6, finalTool: 'answer', signal: new AbortController().signal });

/** A dispatch that logs each request and answers a read with one line and the answer with a fixed sentence. */
export function loggingDispatch(log: ToolRequest[]): ToolDispatch {
  return (request) => {
    log.push(request);
    return Promise.resolve(request.name === 'answer' ? 'Checked.' : '1 item');
  };
}

export interface SentRequest {
  readonly tools: string[];
  readonly messages: number;
  readonly thinking: number;
  /** The content of each tool message of the request. */
  readonly results: string[];
}

/** A scripted model that also notes, for every request, the tools it was bound to and what the messages held. */
export function recordedModel(responses: readonly AIMessage[]): { readonly model: ReturnType<typeof fakeModel>; readonly sent: SentRequest[] } {
  const model = fakeModel();
  for (const response of responses) model.respond(response);
  const sent: SentRequest[] = [];
  const original = model.bindTools.bind(model);
  model.bindTools = ((tools: Parameters<typeof original>[0]) => {
    const bound = original(tools);
    const names = tools.map((entry) => ('name' in entry ? String(entry.name) : '')).sort();
    const invoke = bound.invoke.bind(bound);
    bound.invoke = ((messages: Parameters<typeof invoke>[0], options?: Parameters<typeof invoke>[1]) => {
      const list = Array.isArray(messages) ? (messages as { type: string; content: unknown }[]) : [];
      sent.push({ tools: names, messages: list.length, thinking: JSON.stringify(messages).split('"type":"thinking"').length - 1, results: list.filter((message) => message.type === 'tool').map((message) => String(message.content)) });
      return invoke(messages, options);
    }) as typeof bound.invoke;
    return bound;
  }) as typeof model.bindTools; // the double only records what it is bound and invoked with and delegates to the original
  return { model, sent };
}

/** A reply that asks for the named tools; the answer tool gets a fixed argument. */
export const callingTools = (names: readonly string[], id: string): AIMessage =>
  new AIMessage({ content: '', tool_calls: names.map((name, index) => ({ name, args: name === 'answer' ? { text: 'from the reads' } : {}, id: `${id}-${index}` })) });
