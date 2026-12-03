import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDeepAgent } from 'deepagents';
import { createMiddleware, tool } from 'langchain';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { createCallRecorder, auditChatModel, type AuditedCallContext } from '@neburyx-kit/llm-runtime';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AgentControl, runAgent as RunAgent } from './index.ts';
import { KNOWN_REMOVED_FRAMEWORK_TOOLS, toolListFailures } from './testing/index.ts';
import { answerOffer, controlOf, readOffer } from '../test-support/loop-fixtures.ts';

const ALLOWED = ['answer', 'read_items'];
const check = (over: Partial<Parameters<typeof toolListFailures>[0]>) => toolListFailures({ allowed: ALLOWED, knownRemoved: KNOWN_REMOVED_FRAMEWORK_TOOLS, assembled: [], sent: [], requireAllOnFirst: true, ...over });

/** A model that records the tools it is bound to and answers with plain text. */
class Recording extends FakeListChatModel {
  readonly bound: string[][] = [];
  constructor() {
    super({ responses: ['done'] });
  }
  override bindTools(tools: Parameters<FakeListChatModel['bindTools']>[0]): ReturnType<FakeListChatModel['bindTools']> {
    this.bound.push(tools.map((entry) => ('name' in entry ? String(entry.name) : '')).sort());
    return super.bindTools(tools);
  }
  override async _generate(_messages: BaseMessage[]): Promise<{ generations: { text: string; message: AIMessage }[] }> {
    return { generations: [{ text: 'done', message: new AIMessage('done') }] };
  }
}

const readItems = tool(() => 'read', { name: 'read_items', description: 'Reads the items.', schema: z.object({}) });
const answer = tool(() => 'checked', { name: 'answer', description: 'Gives the answer.', schema: z.object({ text: z.string() }) });
const context: AuditedCallContext = { action: 'agent.turn', actorId: 'actor-1', traceId: 'trace-1' };
const recorder = createCallRecorder({ sink: { record: () => Promise.resolve() }, now: () => '2026-01-02T03:04:05Z', newEventId: () => '00000000-0000-4000-8000-000000000001' });

describe('the check of the tool lists', () => {
  it('fails on a tool that was sent and is not allowed, and names it', () => {
    expect(check({ sent: [['answer', 'delete', 'read_items']] })).toEqual(['request 1: the model was sent "delete", which is extra: it is not on the allowlist']);
  });

  it('fails on a framework tool that is assembled and is neither allowed nor known, and names it; the known ones pass', () => {
    expect(check({ assembled: [['answer', 'read_file', 'read_items', 'task', 'write_todos']] })).toEqual(['request 1: the framework assembled "write_todos", which is extra: neither allowed nor a known framework tool that is removed']);
    expect(check({ assembled: [['answer', 'read_file', 'read_items', 'task']] })).toEqual([]);
  });

  it('fails on an allowed tool that is missing from the first request, and says missing', () => {
    expect(check({ sent: [['answer']] })).toEqual(['request 1: the model was not sent "read_items", which is missing from the allowlist\'s tools']);
    expect(check({ sent: [['answer', 'read_items'], ['answer']] })).toEqual([]);
  });

  it('fails on a tool sent besides the final one on the last call, and names it', () => {
    expect(check({ sent: [['answer', 'read_items'], ['answer', 'read_items']], lastCallOnly: 'answer' })).toEqual(['request 2 (the last call): the model was sent "read_items" besides "answer", which is more than the final tool']);
    expect(check({ sent: [['answer', 'read_items'], ['answer']], lastCallOnly: 'answer' })).toEqual([]);
  });

  it('writes a tool name and the rule, never a value: a failure message holds nothing else', () => {
    expect(check({ assembled: [['SECRET-VALUE-AS-A-NAME']], sent: [['answer', 'read_items']] })).toEqual(['request 1: the framework assembled "SECRET-VALUE-AS-A-NAME", which is extra: neither allowed nor a known framework tool that is removed']);
  });
});

describe('canaries: a hole is found, by tool name', () => {
  it('(ii) a model that no profile matches is sent the framework\'s own tools, among them read_file, task and delete, and the check names them', async () => {
    const model = new Recording();
    const agent = createDeepAgent({ model, tools: [readItems, answer], systemPrompt: 'rules' });
    await agent.invoke({ messages: [new HumanMessage('question')] });
    const failures = check({ sent: model.bound }).join('\n');
    for (const name of ['read_file', 'task', 'delete']) expect(failures).toContain(`"${name}"`);
  });

  it('(i) a hole in the last-call filter of runAgent is found at the sent capture: more than answer is sent, and the extra tool is named', async () => {
    const source = readFileSync(fileURLToPath(new URL('./agent-run.ts', import.meta.url)), 'utf8');
    const hole = '(lastCall ? nameOf(entry) === options.finalTool : allowed.has(nameOf(entry)))';
    expect(source).toContain(hole);
    // a copy of the module with the filter of the last call taken out; the shipped file is never changed
    const copy = fileURLToPath(new URL('./zz-hole-agent-run.ts', import.meta.url));
    writeFileSync(copy, source.replace(hole, 'true'));
    try {
      const mutant = (await import(/* @vite-ignore */ copy)) as { runAgent: typeof RunAgent };
      const inner = new Recording();
      const model = auditChatModel(inner, { recorder, context: () => context, promptId: 'agent.turn', promptVersion: 1, modelRef: 'model-a' });
      const control: AgentControl = controlOf();
      await mutant.runAgent({ model, system: 'rules', user: 'question', control, maxCalls: 1, finalTool: 'answer', signal: new AbortController().signal, tools: [readOffer, answerOffer], dispatch: () => Promise.resolve('read') });
      const failures = check({ sent: inner.bound, lastCallOnly: 'answer', requireAllOnFirst: false });
      expect(failures).toEqual(['request 1 (the last call): the model was sent "read_items" besides "answer", which is more than the final tool']);
    } finally {
      rmSync(copy, { force: true });
    }
  });

  it('a planted extra tool is found at the assembled capture, by name', async () => {
    const assembled: string[][] = [];
    const recorded = createMiddleware({ name: 'Recorder', wrapModelCall: (request, handler) => (assembled.push(request.tools.map((entry) => ('name' in entry ? String(entry.name) : '')).sort()), handler(request)) });
    const planted = createMiddleware({ name: 'Planted', tools: [tool(() => 'x', { name: 'planted_tool', description: 'A planted tool.', schema: z.object({}) })] });
    const agent = createDeepAgent({ model: new Recording(), tools: [readItems, answer], systemPrompt: 'rules', middleware: [recorded, planted] });
    await agent.invoke({ messages: [new HumanMessage('question')] });
    expect(check({ assembled, requireAllOnFirst: false }).some((failure) => failure.includes('"planted_tool"'))).toBe(true);
  });
});
