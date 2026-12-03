import { createDeepAgent } from 'deepagents';
import { tool } from 'langchain';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { AUDITED_MODEL_NAME, auditChatModel, createCallRecorder, type AuditedCallContext, type AuditedModelHook } from '@neburyx-kit/llm-runtime';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AUDITED_PROFILE_KEY, DEFAULT_TOOL_NAMES, PROFILE_KEYS, registerProfiles } from './index.ts';

const context: AuditedCallContext = { action: 'agent.turn', actorId: 'actor-1', traceId: 'trace-1' };
const recorder = createCallRecorder({ sink: { record: () => Promise.resolve() }, now: () => '2026-01-02T03:04:05Z', newEventId: () => '00000000-0000-4000-8000-000000000001' });
const hookOf = (modelRef: string): AuditedModelHook => ({ recorder, context: () => context, promptId: 'agent.turn', promptVersion: 1, modelRef });

interface Seen {
  readonly bound: string[][];
  readonly sent: string[];
}

/** A scripted model that notes the tools it is bound to and, for every call, the whole messages it is sent (type, content and extra fields). */
function recordingModel(): { readonly model: ReturnType<typeof fakeModel>; readonly seen: Seen } {
  const seen: Seen = { bound: [], sent: [] };
  const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
  const original = model.bindTools.bind(model);
  model.bindTools = ((tools: Parameters<typeof original>[0]) => {
    seen.bound.push(tools.map((entry) => ('name' in entry ? String(entry.name) : '')).sort());
    const bound = original(tools);
    const invoke = bound.invoke.bind(bound);
    bound.invoke = ((messages: BaseMessage[], options?: never) => {
      seen.sent.push(JSON.stringify(messages.map((message) => ({ type: message.type, content: message.content, extra: message.additional_kwargs }))));
      return invoke(messages, options);
    }) as typeof bound.invoke;
    return bound;
  }) as typeof model.bindTools; // the double only records what it is bound and invoked with and delegates to the original
  return { model, seen };
}

const readItems = tool(() => 'read', { name: 'read_items', description: 'Reads the items.', schema: z.object({}) });
const answer = tool(() => 'checked', { name: 'answer', description: 'Gives the answer.', schema: z.object({ text: z.string() }) });

/** A two-call loop through deepagents on the audited model, with the profile or, when `profileless`, with the identifier taken away. */
async function loop(profileless: boolean, modelRef = 'model-a'): Promise<Seen> {
  registerProfiles();
  const { model, seen } = recordingModel();
  const wrapped = auditChatModel(model, hookOf(modelRef));
  if (profileless) Object.defineProperty(wrapped, 'model_name', { value: undefined });
  await createDeepAgent({ model: wrapped, tools: [readItems, answer], systemPrompt: 'rules' }).invoke({ messages: [new HumanMessage('question')] });
  return seen;
}

describe('the pair registerProfiles and AUDITED_MODEL_NAME', () => {
  it('names the profile of the audited model by the prefix of its fixed identifier, whatever model is configured, so a model id with a colon cannot stop the profile resolving', () => {
    expect(PROFILE_KEYS).toContain(AUDITED_PROFILE_KEY);
    expect(AUDITED_PROFILE_KEY).toBe(AUDITED_MODEL_NAME.split(':')[0]);
    for (const modelRef of ['model-a', 'family:8b', 'a:b:c']) {
      const model = auditChatModel(fakeModel(), hookOf(modelRef));
      expect(Reflect.get(model, 'model_name')).toBe(AUDITED_MODEL_NAME);
      expect(String(Reflect.get(model, 'model_name')).split(':')[0]).toBe(AUDITED_PROFILE_KEY);
    }
  });

  it('has deepagents remove its own tools from every request, so the model is bound only to the offered tools; a model with no identifier is sent them', async () => {
    const without = await loop(true);
    expect(without.bound.flat()).toContain('read_file');
    const withProfile = await loop(false);
    expect(withProfile.bound.length).toBeGreaterThan(1);
    for (const names of withProfile.bound) {
      for (const name of DEFAULT_TOOL_NAMES) expect(names).not.toContain(name);
      expect(names.every((name) => name === 'answer' || name === 'read_items')).toBe(true);
    }
  });

  it('changes nothing but the tools: every call sends the same whole messages (type, content, extra fields) with the profile and without it', async () => {
    const without = await loop(true);
    const withProfile = await loop(false);
    expect(withProfile.sent.length).toBeGreaterThan(1);
    expect(withProfile.sent).toEqual(without.sent);
    expect(withProfile.bound).not.toEqual(without.bound);
  });
});
