import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TOOL_NAMES, runAgent, type ToolRequest } from './index.ts';
import { answerOffer, baseOptions, controlOf, loggingDispatch, readOffer } from '../test-support/loop-fixtures.ts';

describe('the thinnest agent turn', () => {
  it('asks the host for each tool the model calls, in order, with its name and arguments, and offers exactly the tools given', async () => {
    const log: ToolRequest[] = [];
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'one item' } }]).respond(new AIMessage('Done.'));
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch(log) });
    expect(log.map((request) => [request.name, request.args])).toEqual([['read_items', {}], ['answer', { text: 'one item' }]]);
    expect(log.every((request) => request.callId.length > 0)).toBe(true);
    expect(run.called.map((entry) => entry.name)).toEqual(['read_items', 'answer']);
    expect(run.offered[0]).toEqual(['answer', 'read_items']);
  });

  it('hands the model the text the host returned', async () => {
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }])
      .respond((messages) => {
        seen.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: () => Promise.resolve('three items found') });
    expect(seen[0]).toContain('three items found');
  });

  it('binds to the model only the offered tools: none of the framework\'s own, in any request', async () => {
    const inner = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
    const bound: string[][] = [];
    const original = inner.bindTools.bind(inner);
    inner.bindTools = ((tools: Parameters<typeof original>[0]) => {
      bound.push(tools.map((entry) => ('name' in entry ? String(entry.name) : '')).sort());
      return original(tools);
    }) as typeof inner.bindTools; // the double only records the tools it is bound with and delegates to the original, so its type is unchanged
    const run = await runAgent({ ...baseOptions(controlOf()), model: inner, tools: [readOffer, answerOffer], dispatch: loggingDispatch([]) });
    expect(bound.length).toBeGreaterThan(0);
    for (const names of bound) {
      for (const name of DEFAULT_TOOL_NAMES) expect(names).not.toContain(name);
      expect(names.every((name) => name === 'answer' || name === 'read_items')).toBe(true);
    }
    for (const request of run.offered) for (const name of DEFAULT_TOOL_NAMES) expect(request).not.toContain(name);
  });
});
