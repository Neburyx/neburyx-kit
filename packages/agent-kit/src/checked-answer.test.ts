import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { describe, expect, it } from 'vitest';
import { ACCEPTED_TEXT, ALREADY_ANSWERED_TEXT, createCheckedAnswer, runAgent, type AnswerCheck, type CheckedAnswer, type ToolDispatch } from './index.ts';
import { answerOffer, baseOptions, callingTools, controlOf, readOffer, recordedModel } from '../test-support/loop-fixtures.ts';

const tools = [readOffer, answerOffer];
const accept = (value: string): (() => Promise<AnswerCheck<string>>) => () => Promise.resolve({ accepted: true, value });
const refuse = (reply: string): (() => Promise<AnswerCheck<string>>) => () => Promise.resolve({ accepted: false, reply });
const request = { callId: 'c1', name: 'answer', args: { text: 'x' } };

/** A dispatch that routes the final tool to the checked answer tool and answers a read with one line. */
const routing = <T>(answer: CheckedAnswer<T>): ToolDispatch => (asked, control) => (asked.name === 'answer' ? answer.handle(asked, control) : Promise.resolve('1 item'));

describe('the checked answer tool', () => {
  it('holds an accepted value once, sets answered and stop, and gives the model the accepted text', async () => {
    const answer = createCheckedAnswer(accept('the answer'));
    const control = controlOf();
    expect(answer.value()).toBeUndefined();
    expect(await answer.handle(request, control)).toBe(ACCEPTED_TEXT);
    expect(answer.value()).toBe('the answer');
    expect(control).toMatchObject({ answered: true, stop: true });
  });

  it('gives the model the host\'s sentence on a refusal and holds nothing', async () => {
    const answer = createCheckedAnswer(refuse('Cite a read.'));
    const control = controlOf();
    expect(await answer.handle(request, control)).toBe('Cite a read.');
    expect(answer.value()).toBeUndefined();
    expect(control).toMatchObject({ answered: false, stop: false });
  });

  it('does not call the check again after an answer was accepted, and keeps the first value', async () => {
    let checks = 0;
    const answer = createCheckedAnswer(() => {
      checks += 1;
      return Promise.resolve<AnswerCheck<string>>({ accepted: true, value: `value-${checks}` });
    });
    const control = controlOf();
    await answer.handle(request, control);
    expect(await answer.handle(request, control)).toBe(ALREADY_ANSWERED_TEXT);
    expect(checks).toBe(1);
    expect(answer.value()).toBe('value-1');
  });

  it('does not catch an error the check throws, and holds nothing', async () => {
    const failure = new Error('the check failed');
    const answer = createCheckedAnswer(() => Promise.reject(failure));
    await expect(answer.handle(request, controlOf())).rejects.toBe(failure);
    expect(answer.value()).toBeUndefined();
  });
});

describe('a turn that answers through the checked tool', () => {
  it('ends before the next model call with the end answered, holding the accepted value', async () => {
    let received = 0;
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }])
      .respondWithTools([{ name: 'answer', args: { text: 'one item' } }])
      .respond(() => {
        received += 1;
        return new AIMessage('never asked');
      });
    const answer = createCheckedAnswer(accept('one item'));
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer) });
    expect(run.end).toBe('answered');
    expect(answer.value()).toBe('one item');
    expect(received).toBe(0);
  });

  it('goes on after a refusal, and the model reads the host\'s sentence', async () => {
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'answer', args: { text: 'first' } }])
      .respond((messages) => {
        seen.push(messages.map((message) => JSON.stringify(message.content)).join('\n'));
        return new AIMessage({ content: '', tool_calls: [{ name: 'answer', args: { text: 'second' }, id: 's2' }] });
      })
      .respond(new AIMessage('Done.'));
    const asked: string[] = [];
    const answer = createCheckedAnswer((args) => {
      asked.push(String(args['text']));
      return Promise.resolve<AnswerCheck<string>>(args['text'] === 'second' ? { accepted: true, value: 'second' } : { accepted: false, reply: 'Cite a read first.' });
    });
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer) });
    expect(seen[0]).toContain('Cite a read first.');
    expect(asked).toEqual(['first', 'second']);
    expect(run.end).toBe('answered');
  });

  it('ends with no answer and the end call-limit when the refusal is on the last call', async () => {
    const model = fakeModel().respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
    const answer = createCheckedAnswer(refuse('Not yet.'));
    const run = await runAgent({ ...baseOptions(controlOf()), maxCalls: 1, model, tools, dispatch: routing(answer) });
    expect(run.end).toBe('call-limit');
    expect(answer.value()).toBeUndefined();
  });

  it('runs the second request of the final tool in one response against the first answer: the check is not called again', async () => {
    const { model } = recordedModel([callingTools(['answer', 'answer'], 'twice'), new AIMessage('Done.')]);
    let checks = 0;
    const answer = createCheckedAnswer(() => {
      checks += 1;
      return Promise.resolve<AnswerCheck<string>>({ accepted: true, value: `v${checks}` });
    });
    await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer) });
    expect(checks).toBe(1);
    expect(answer.value()).toBe('v1');
  });

  it('returns the text of a model that asks for no tool nowhere: no answer is held and the end is no-tool-call', async () => {
    const model = fakeModel().respond(new AIMessage('The answer is 42.'));
    const answer = createCheckedAnswer(accept('never'));
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer) });
    expect(run.end).toBe('no-tool-call');
    expect(answer.value()).toBeUndefined();
    expect(JSON.stringify(run)).not.toContain('42');
  });

  it('throws the error of a check, with nothing held', async () => {
    const model = fakeModel().respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('never asked'));
    const failure = new Error('the check failed');
    const answer = createCheckedAnswer(() => Promise.reject(failure));
    await expect(runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer) })).rejects.toBe(failure);
    expect(answer.value()).toBeUndefined();
  });

  it('does not call the check when the arguments do not fit the final tool\'s schema', async () => {
    const model = fakeModel().respondWithTools([{ name: 'answer', args: { text: 7 } }]).respond(new AIMessage('Done.'));
    let checks = 0;
    const answer = createCheckedAnswer(() => {
      checks += 1;
      return Promise.resolve<AnswerCheck<string>>({ accepted: true, value: 'x' });
    });
    await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer) });
    expect(checks).toBe(0);
  });
});

describe('how a turn ended', () => {
  it('is refused when beforeCall refuses a request', async () => {
    const model = fakeModel().respond(new AIMessage('never asked'));
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(createCheckedAnswer(accept('x'))), beforeCall: () => false });
    expect(run.end).toBe('refused');
  });

  it('is stopped when a dispatch sets stop without an answer', async () => {
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respond(new AIMessage('never asked'));
    const dispatch: ToolDispatch = (_asked, control) => {
      control.stop = true;
      return Promise.resolve('stopped');
    };
    expect((await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch })).end).toBe('stopped');
  });

  it('is call-limit at the call ceiling', async () => {
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'read_items', args: {} }]).respond(new AIMessage('Done.'));
    const run = await runAgent({ ...baseOptions(controlOf()), maxCalls: 2, model, tools, dispatch: routing(createCheckedAnswer(accept('x'))) });
    expect(run.end).toBe('call-limit');
  });

  it('is answered, not stopped, when an answer was accepted before the stop', async () => {
    const model = fakeModel().respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('never asked'));
    const control = controlOf();
    const run = await runAgent({ ...baseOptions(control), model, tools, dispatch: routing(createCheckedAnswer(accept('x'))) });
    expect(control.stop).toBe(true);
    expect(run.end).toBe('answered');
  });
});
