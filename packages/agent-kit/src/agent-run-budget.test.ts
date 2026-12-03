import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { describe, expect, it } from 'vitest';
import { createCheckedAnswer, createRunBudget, createTurnBudget, runAgent, type AnswerCheck, type Budget, type ToolDispatch } from './index.ts';
import { answerOffer, baseOptions, callingTools, controlOf, readOffer, recordedModel } from '../test-support/loop-fixtures.ts';

const tools = [readOffer, answerOffer];
const LIMIT_SENTENCE = 'The limit on reads for this turn is reached. Give the answer now.';

const accepting = () => createCheckedAnswer<string>(() => Promise.resolve<AnswerCheck<string>>({ accepted: true, value: 'x' }));
const routing = (answer: ReturnType<typeof accepting>, reads: string[] = []): ToolDispatch => (asked, control) => {
  if (asked.name === 'answer') return answer.handle(asked, control);
  reads.push(asked.name);
  return Promise.resolve('1 item');
};

describe('a turn over its tool budget', () => {
  it('is stopped by the host\'s counter: the model reads the sentence, only the final tool is offered next and the turn still ends through the checked answer tool', async () => {
    const { model, sent } = recordedModel([callingTools(['read_items'], 'r1'), callingTools(['read_items'], 'r2'), callingTools(['read_items'], 'r3'), callingTools(['answer'], 'a1'), new AIMessage('Done.')]);
    const reads: string[] = [];
    const answer = accepting();
    const run = createRunBudget({ toolCalls: 10 });
    const result = await runAgent({ ...baseOptions(controlOf()), maxCalls: 8, model, tools, dispatch: routing(answer, reads), budget: run.beginTurn({ toolCalls: 2 }) });
    expect(reads).toEqual(['read_items', 'read_items']);
    expect(sent.flatMap((call) => call.results)).toContain(LIMIT_SENTENCE);
    expect(sent.at(-1)?.tools).toEqual(['answer']);
    expect(result.end).toBe('answered');
    expect(result.called.map((entry) => entry.name)).toEqual(['read_items', 'read_items', 'answer']);
  });

  it('is stopped by the run\'s counter in a second turn although its own limit is not reached', async () => {
    const run = createRunBudget({ toolCalls: 3 });
    const turn = async (replies: AIMessage[]) => {
      const { model, sent } = recordedModel(replies);
      const reads: string[] = [];
      const result = await runAgent({ ...baseOptions(controlOf()), maxCalls: 8, model, tools, dispatch: routing(accepting(), reads), budget: run.beginTurn({ toolCalls: 99 }) });
      return { reads, sent, result };
    };
    const first = await turn([callingTools(['read_items'], 'f1'), callingTools(['read_items'], 'f2'), callingTools(['answer'], 'f3'), new AIMessage('Done.')]);
    expect(first.reads).toHaveLength(2);
    const second = await turn([callingTools(['read_items'], 's1'), callingTools(['read_items'], 's2'), callingTools(['answer'], 's3'), new AIMessage('Done.')]);
    expect(second.reads).toHaveLength(1);
    expect(second.sent.flatMap((call) => call.results)).toContain(LIMIT_SENTENCE);
    expect(second.sent.at(-1)?.tools).toEqual(['answer']);
    expect(second.result.end).toBe('answered');
  });

  it('never refuses the final tool by a tool-call limit, even a limit of zero', async () => {
    const model = fakeModel().respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('never asked'));
    const answer = accepting();
    const result = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(answer), budget: createTurnBudget({ toolCalls: 0 }) });
    expect(result.end).toBe('answered');
    expect(answer.value()).toBe('x');
  });
});

describe('a run over its model-call budget', () => {
  it('makes no model call for a turn that would pass the run\'s limit and reports the end budget', async () => {
    const run = createRunBudget({ modelCalls: 2 });
    const firstModel = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
    const first = await runAgent({ ...baseOptions(controlOf()), model: firstModel, tools, dispatch: routing(accepting()), budget: run.beginTurn() });
    expect(first).toMatchObject({ end: 'answered', modelCalls: 2 });
    let received = 0;
    const secondModel = fakeModel().respond(() => {
      received += 1;
      return new AIMessage('never asked');
    });
    const control = controlOf();
    const second = await runAgent({ ...baseOptions(control), model: secondModel, tools, dispatch: routing(accepting()), budget: run.beginTurn() });
    expect(received).toBe(0);
    expect(second).toMatchObject({ end: 'budget', modelCalls: 0 });
    expect(control.calls).toBe(0);
  });
});

describe('a request that would have been trimmed but is not sent because the model-call budget refuses it', () => {
  it('reports no trim and no stub, and does not tell the host to take reads back', async () => {
    const run = createRunBudget({ modelCalls: 2 });
    const { model } = recordedModel([callingTools(['read_items'], 'c1'), callingTools(['read_items'], 'c2'), callingTools(['answer'], 'c3'), new AIMessage('Done.')]);
    const told: number[] = [];
    const control = controlOf();
    const result = await runAgent({ ...baseOptions(control), maxCalls: 8, model, tools, dispatch: routing(accepting()), budget: run.beginTurn(), beforeCall: (request) => request.messages.length <= 3, onTrim: (kept) => told.push(kept) });
    expect(result).toMatchObject({ end: 'budget', modelCalls: 2, trimmed: false, stubbed: 0 });
    expect(told).toEqual([]);
    expect(control.answerOnly).toBe(false);
  });
});

describe('a loop with no limits for the fixed dimensions', () => {
  it('runs as before', async () => {
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'x' } }]).respond(new AIMessage('Done.'));
    const result = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: routing(accepting()), budget: createRunBudget({}).beginTurn({ pages: 1 }) });
    expect(result.end).toBe('answered');
  });
});

describe('a host that spends a dimension of its own name from its dispatch', () => {
  it('is refused past the limit by the same counters', async () => {
    const budget: Budget = createRunBudget({ pages: 2 }).beginTurn();
    const outcomes: boolean[] = [];
    const model = fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'read_items', args: {} }]).respond(new AIMessage('Done.'));
    const dispatch: ToolDispatch = () => {
      outcomes.push(budget.spend('pages').ok);
      return Promise.resolve('1 item');
    };
    await runAgent({ ...baseOptions(controlOf()), maxCalls: 6, model, tools, dispatch, budget });
    expect(outcomes).toEqual([true, true, false]);
  });
});
