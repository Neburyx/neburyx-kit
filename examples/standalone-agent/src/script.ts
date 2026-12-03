import { AIMessage, fakeModel } from '@neburyx-kit/agent-kit/testing';
import { refOf } from './fixture.ts';
import { ANSWER_TOOL } from './answer.ts';

/** A scripted model: each entry is what the model asks for on its next call. The stub never reads the question; it plays the script. */
export type Script = readonly { readonly name: string; readonly args: Readonly<Record<string, unknown>> }[][];

export function scriptedModel(script: Script, heard: string[] = []) {
  const model = fakeModel();
  for (const calls of script) model.respondWithTools(calls.map((call) => ({ name: call.name, args: { ...call.args } })));
  model.respond((messages) => {
    heard.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
    return new AIMessage('Done.');
  });
  return model;
}

export const search = (property: string, value: string) => ({ name: 'search_entities', args: { property, value } });
export const answer = (sentences: readonly { readonly text: string; readonly citations: readonly unknown[] }[]) => ({ name: ANSWER_TOOL, args: { sentences } });
export const elementCitation = (id: string) => ({ kind: 'element', ref: refOf(id) });
