import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { describe, expect, it } from 'vitest';
import { runAgent, type ToolDispatch, type ToolRequest } from './index.ts';
import { answerOffer, baseOptions, callingTools, controlOf, loggingDispatch, readOffer, recordedModel } from '../test-support/loop-fixtures.ts';

const tools = [readOffer, answerOffer];

describe('a name that is not offered', () => {
  it.each(['write_file', 'task', 'ls', 'dropEverything'])('does not ask the host when the model names %s, and tells the model the tool is not available', async (name) => {
    const log: ToolRequest[] = [];
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name, args: {} }])
      .respond((messages) => {
        seen.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: loggingDispatch(log) });
    expect(log).toEqual([]);
    expect(run.called).toEqual([]);
    expect(seen[0]).toContain('This tool is not available now.');
  });
});

describe('the last call', () => {
  it('offers and runs only the final tool on the last allowed call, and reports a read asked for after it was kept for the answer', async () => {
    const log: ToolRequest[] = [];
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'read_items', args: {} }, { name: 'answer', args: { text: 'x' } }]);
    const run = await runAgent({ ...baseOptions(controlOf()), maxCalls: 2, model, tools, dispatch: loggingDispatch(log) });
    expect(run.modelCalls).toBe(2);
    expect(run.offered).toEqual([['answer', 'read_items'], ['answer']]);
    expect(log.map((request) => request.name)).toEqual(['read_items', 'answer']);
    expect(run.reserveRefused).toBe(true);
  });

  it('reports no refused read when the model asked for none on the last call', async () => {
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
    const run = await runAgent({ ...baseOptions(controlOf()), maxCalls: 2, model, tools, dispatch: loggingDispatch([]) });
    expect(run.reserveRefused).toBe(false);
  });
});

describe('a stop or an answer-only request from the host', () => {
  it('ends the turn at once when a dispatch sets stop: no later tool of the same response runs and no further model call is made', async () => {
    const log: string[] = [];
    let received = 0;
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'answer', args: { text: 'late' } }])
      .respond(() => {
        received += 1;
        return new AIMessage('never asked');
      });
    const dispatch: ToolDispatch = (request, control) => {
      log.push(request.name);
      control.stop = true;
      return Promise.resolve('stopped');
    };
    await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch });
    expect(log).toEqual(['read_items']);
    expect(received).toBe(0);
  });

  it('offers only the final tool, and runs nothing else, once a dispatch asks for the answer', async () => {
    const log: string[] = [];
    const control = controlOf();
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'read_items', args: {} }, { name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
    const dispatch: ToolDispatch = (request) => {
      log.push(request.name);
      if (request.name === 'read_items') control.answerOnly = true;
      return Promise.resolve('limit');
    };
    const run = await runAgent({ ...baseOptions(control), model, tools, dispatch });
    expect(run.offered[1]).toEqual(['answer']);
    expect(log).toEqual(['read_items', 'answer']);
  });
});

describe('a dispatch that throws', () => {
  it('has the same error thrown from the turn, and nothing of it reaches the model', async () => {
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }])
      .respond((messages) => {
        seen.push(JSON.stringify(messages));
        return new AIMessage('never asked');
      });
    const failure = new Error('the host refused');
    await expect(runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: () => Promise.reject(failure) })).rejects.toBe(failure);
    expect(seen).toEqual([]);
  });
});

describe('a call whose arguments do not fit', () => {
  it('does not ask the host and tells the model so in a fixed sentence with nothing of the framework\'s error', async () => {
    const log: ToolRequest[] = [];
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'answer', args: { text: 7 } }])
      .respond((messages) => {
        seen.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage('Done.');
      });
    await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: loggingDispatch(log) });
    expect(log).toEqual([]);
    expect(seen[0]).toContain('The arguments did not fit this tool. Call it again with exactly its values.');
    expect(seen[0]).not.toContain('node_modules');
  });
});

describe('the thinking blocks of a call whose list of tools differs from the one before', () => {
  it('are taken out of the history of the last call, which offers the final tool only, and kept in a call whose list is the same', async () => {
    const thought = (text: string) => ({ type: 'thinking', thinking: '', signature: `sig-${text}` });
    const { model, sent } = recordedModel([
      new AIMessage({ content: [thought('one')], tool_calls: [{ name: 'read_items', args: {}, id: 'c1' }] }),
      new AIMessage({ content: [thought('two')], tool_calls: [{ name: 'answer', args: { text: 'x' }, id: 'c2' }] }),
      new AIMessage({ content: [thought('three')], tool_calls: [{ name: 'answer', args: { text: 'y' }, id: 'c3' }] }),
      new AIMessage('Done.'),
    ]);
    await runAgent({ ...baseOptions(controlOf()), maxCalls: 3, model, tools, dispatch: loggingDispatch([]) });
    expect(sent.map((call) => call.tools)).toEqual([['answer', 'read_items'], ['answer', 'read_items'], ['answer']]);
    expect(sent.map((call) => call.thinking)).toEqual([0, 1, 0]);
  });

  it('runs the calls of one response one after another', async () => {
    const order: string[] = [];
    const { model } = recordedModel([callingTools(['read_items', 'read_items', 'answer'], 'p1'), new AIMessage('Done.')]);
    const dispatch: ToolDispatch = async (request) => {
      order.push(`start:${request.name}`);
      await Promise.resolve();
      order.push(`end:${request.name}`);
      return 'ok';
    };
    await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch });
    expect(order).toEqual(['start:read_items', 'end:read_items', 'start:read_items', 'end:read_items', 'start:answer', 'end:answer']);
  });
});
