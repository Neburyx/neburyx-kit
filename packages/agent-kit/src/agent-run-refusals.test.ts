import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { createTurnBudget, runAgent, type ToolDispatch, type ToolRefusal, type ToolRequest } from './index.ts';
import { resetTracingGuardForTest } from './framework-guard.ts';
import { answerOffer, baseOptions, controlOf, loggingDispatch, readOffer } from '../test-support/loop-fixtures.ts';

afterEach(resetTracingGuardForTest);

const MARKER = 'zebra-marker-4417';

describe('a call to a name that is not offered', () => {
  it('is reported once, awaited before the model reads the sentence, with no name and no dispatch', async () => {
    const order: string[] = [];
    const refusals: ToolRefusal[] = [];
    const dispatched: ToolRequest[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: `shell_${MARKER}`, args: { command: MARKER } }])
      .respond((messages) => {
        order.push(`model-read:${messages.map((message) => JSON.stringify(message.content)).join('|').includes('not available') ? 'sentence' : 'none'}`);
        return new AIMessage('Done.');
      });
    const onRefused = async (refusal: ToolRefusal): Promise<void> => {
      order.push('hook-start');
      await new Promise((resolve) => setTimeout(resolve, 20));
      refusals.push(refusal);
      order.push('hook-end');
    };
    await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch(dispatched), onRefused });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.reason).toBe('unknown-tool');
    expect('name' in (refusals[0] ?? {})).toBe(false);
    expect(JSON.stringify(refusals)).not.toContain(MARKER);
    expect(dispatched).toEqual([]);
    expect(order).toEqual(['hook-start', 'hook-end', 'model-read:sentence']);
  });

  it('gets a call ID the loop makes when the framework gave none, never the name', async () => {
    const refusals: ToolRefusal[] = [];
    const model = fakeModel().respondWithTools([{ name: 'nothing_here', args: {} }]).respond(new AIMessage('Done.'));
    await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch([]), onRefused: (refusal) => void refusals.push(refusal) });
    expect(refusals[0]?.callId.length).toBeGreaterThan(0);
    expect(refusals[0]?.callId).not.toBe('nothing_here');
  });
});

describe('a call whose arguments do not fit', () => {
  it('is reported as invalid-arguments with the offered name and none of the argument values', async () => {
    const refusals: ToolRefusal[] = [];
    const dispatched: ToolRequest[] = [];
    const model = fakeModel().respondWithTools([{ name: 'answer', args: { text: { nested: MARKER } } }]).respond(new AIMessage('Done.'));
    await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch(dispatched), onRefused: (refusal) => void refusals.push(refusal) });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ reason: 'invalid-arguments', name: 'answer' });
    expect(JSON.stringify(refusals)).not.toContain(MARKER);
    expect(dispatched).toEqual([]);
  });
});

describe('a hook that fails', () => {
  it.each([
    ['throws', (): never => { throw new Error('refused-by-host'); }],
    ['rejects', (): Promise<void> => Promise.reject(new Error('refused-by-host'))],
  ])('%s: the turn ends, no further model call is made, the error is thrown and no later call is reported', async (_how, onRefused) => {
    const seen: ToolRefusal[] = [];
    let modelCalls = 0;
    const model = fakeModel()
      .respondWithTools([{ name: 'nothing_here', args: {} }, { name: 'also_nothing', args: {} }])
      .respond(() => {
        modelCalls += 1;
        return new AIMessage('Done.');
      });
    const control = controlOf();
    await expect(runAgent({ ...baseOptions(control), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch([]), onRefused: (refusal) => { seen.push(refusal); return onRefused(); } })).rejects.toThrow('refused-by-host');
    expect(control.stop).toBe(true);
    expect(seen).toHaveLength(1);
    expect(modelCalls).toBe(0);
  });

  it('a hook that resolves, or no hook, changes nothing else', async () => {
    const make = () => fakeModel().respondWithTools([{ name: 'read_items', args: {} }]).respondWithTools([{ name: 'answer', args: { text: 'one item' } }]).respond(new AIMessage('Done.'));
    const plain = await runAgent({ ...baseOptions(controlOf()), model: make(), tools: [readOffer, answerOffer], dispatch: loggingDispatch([]) });
    const hooked = await runAgent({ ...baseOptions(controlOf()), model: make(), tools: [readOffer, answerOffer], dispatch: loggingDispatch([]), onRefused: () => undefined });
    expect(hooked).toEqual(plain);
  });
});

describe('a read asked for in the same response as the final tool', () => {
  it('is reported as reserved-for-answer with its offered name', async () => {
    const refusals: ToolRefusal[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }])
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'answer', args: { text: 'x' } }]);
    await runAgent({ ...baseOptions(controlOf()), maxCalls: 2, model, tools: [readOffer, answerOffer], dispatch: loggingDispatch([]), onRefused: (refusal) => void refusals.push(refusal) });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ reason: 'reserved-for-answer', name: 'read_items' });
  });
});

describe('a call over the tool-call limit', () => {
  it('is reported as tool-limit with its offered name, and the turn goes on', async () => {
    const refusals: ToolRefusal[] = [];
    const dispatched: ToolRequest[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'read_items', args: {} }])
      .respondWithTools([{ name: 'answer', args: { text: 'x' } }])
      .respond(new AIMessage('Done.'));
    await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch(dispatched), budget: createTurnBudget({ toolCalls: 1 }), onRefused: (refusal) => void refusals.push(refusal) });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ reason: 'tool-limit', name: 'read_items' });
    expect(dispatched.map((request) => request.name)).toEqual(['read_items', 'answer']);
  });
});

describe('calls after the turn was stopped', () => {
  it('are reported as turn-stopped, and the stopping call itself is not', async () => {
    const refusals: ToolRefusal[] = [];
    const dispatched: ToolRequest[] = [];
    const control = controlOf();
    const dispatch: ToolDispatch = (request) => {
      dispatched.push(request);
      control.stop = true;
      return { kind: 'result', text: 'stopped here' } as never;
    };
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'read_items', args: {} }, { name: 'answer', args: { text: 'x' } }])
      .respond(new AIMessage('Done.'));
    await runAgent({ ...baseOptions(control), model, tools: [readOffer, answerOffer], dispatch, onRefused: (refusal) => void refusals.push(refusal) });
    expect(dispatched).toHaveLength(1);
    expect(refusals.map((refusal) => refusal.reason)).toEqual(['turn-stopped', 'turn-stopped']);
    expect(refusals.map((refusal) => refusal.name)).toEqual(['read_items', 'answer']);
  });
});

describe('a response with several refusals', () => {
  it('reports them one after another in the order asked, even when the hook is slow', async () => {
    const seen: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'ghost_one', args: {} }, { name: 'answer', args: { text: { bad: 1 } } }, { name: 'ghost_two', args: {} }])
      .respond(new AIMessage('Done.'));
    let active = 0;
    await runAgent({
      ...baseOptions(controlOf()),
      model,
      tools: [readOffer, answerOffer],
      dispatch: loggingDispatch([]),
      onRefused: async (refusal) => {
        active += 1;
        expect(active).toBe(1);
        await new Promise((resolve) => setTimeout(resolve, seen.length === 0 ? 30 : 1));
        seen.push(`${refusal.reason}:${refusal.name ?? '-'}`);
        active -= 1;
      },
    });
    expect(seen).toEqual(['unknown-tool:-', 'invalid-arguments:answer', 'unknown-tool:-']);
  });
});

describe('a host dispatch that throws', () => {
  const throwing: ToolDispatch = () => {
    throw new Error('dispatch-broke');
  };

  it('stops the turn, rethrows, and reports a later call of the response as turn-stopped', async () => {
    const refusals: ToolRefusal[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'read_items', args: {} }])
      .respond(new AIMessage('Done.'));
    await expect(runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: throwing, onRefused: (refusal) => void refusals.push(refusal) })).rejects.toThrow('dispatch-broke');
    expect(refusals.map((refusal) => refusal.reason)).toEqual(['turn-stopped']);
  });

  it('reports a later unknown, over-reserved or badly-argued call as turn-stopped, not for its own reason', async () => {
    const refusals: ToolRefusal[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'ghost_tool', args: {} }, { name: 'answer', args: { text: { bad: 1 } } }])
      .respond(new AIMessage('Done.'));
    await expect(runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: throwing, onRefused: (refusal) => void refusals.push(refusal) })).rejects.toThrow('dispatch-broke');
    expect(refusals.map((refusal) => `${refusal.reason}:${refusal.name ?? '-'}`)).toEqual(['turn-stopped:-', 'turn-stopped:answer']);
  });

  it('reports nothing after a hook that failed on the first of them', async () => {
    const seen: ToolRefusal[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'read_items', args: {} }, { name: 'ghost_tool', args: {} }])
      .respond(new AIMessage('Done.'));
    await expect(
      runAgent({
        ...baseOptions(controlOf()),
        model,
        tools: [readOffer, answerOffer],
        dispatch: throwing,
        onRefused: (refusal) => {
          seen.push(refusal);
          throw new Error('hook-broke');
        },
      }),
    ).rejects.toThrow('dispatch-broke');
    expect(seen).toHaveLength(1);
  });
});

describe('a response of dispatched and refused calls', () => {
  it('reports each refusal between the dispatches of the calls before and after it, whatever the hook costs', async () => {
    const order: string[] = [];
    const dispatch: ToolDispatch = (request) => {
      order.push(`dispatch:${request.name}`);
      return Promise.resolve('1 item');
    };
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'ghost_tool', args: {} }, { name: 'read_items', args: {} }, { name: 'answer', args: { text: { bad: 1 } } }])
      .respond(new AIMessage('Done.'));
    await runAgent({
      ...baseOptions(controlOf()),
      model,
      tools: [readOffer, answerOffer],
      dispatch,
      onRefused: async (refusal) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        order.push(`report:${refusal.reason}`);
      },
    });
    expect(order).toEqual(['dispatch:read_items', 'report:unknown-tool', 'dispatch:read_items', 'report:invalid-arguments']);
  });

  it('a hook that rejects on the second call leaves the first call dispatched and the third not dispatched', async () => {
    const dispatched: string[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'ghost_tool', args: {} }, { name: 'read_items', args: {} }])
      .respond(new AIMessage('Done.'));
    await expect(
      runAgent({
        ...baseOptions(controlOf()),
        model,
        tools: [readOffer, answerOffer],
        dispatch: (request) => {
          dispatched.push(request.name);
          return Promise.resolve('1 item');
        },
        onRefused: () => Promise.reject(new Error('hook-broke')),
      }),
    ).rejects.toThrow('hook-broke');
    expect(dispatched).toEqual(['read_items']);
  });
});

describe('a hook that fails on each of the other reasons', () => {
  const failing = (): never => {
    throw new Error('hook-broke');
  };

  it('on reserved-for-answer ends the turn with that error and no further model call', async () => {
    let later = 0;
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }])
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'answer', args: { text: 'x' } }])
      .respond(() => ((later += 1), new AIMessage('Done.')));
    await expect(runAgent({ ...baseOptions(controlOf()), maxCalls: 2, model, tools: [readOffer, answerOffer], dispatch: loggingDispatch([]), onRefused: failing })).rejects.toThrow('hook-broke');
    expect(later).toBe(0);
  });

  it('on tool-limit ends the turn with that error and no further model call', async () => {
    let later = 0;
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }])
      .respond(() => ((later += 1), new AIMessage('Done.')));
    await expect(runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: loggingDispatch([]), budget: createTurnBudget({ toolCalls: 0 }), onRefused: failing })).rejects.toThrow('hook-broke');
    expect(later).toBe(0);
  });

  it('on turn-stopped ends the turn with that error', async () => {
    const control = controlOf();
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'read_items', args: {} }])
      .respond(new AIMessage('Done.'));
    await expect(
      runAgent({
        ...baseOptions(control),
        model,
        tools: [readOffer, answerOffer],
        dispatch: () => {
          control.stop = true;
          return Promise.resolve('stopped');
        },
        onRefused: failing,
      }),
    ).rejects.toThrow('hook-broke');
  });
});

describe('an error that is not the framework\'s own input error', () => {
  it('is not reported as invalid-arguments', async () => {
    const refusals: ToolRefusal[] = [];
    const control = new AbortController();
    const model = fakeModel()
      .respondWithTools([{ name: 'read_items', args: {} }, { name: 'read_items', args: {} }])
      .respond(new AIMessage('Done.'));
    const run = runAgent({
      ...baseOptions(controlOf()),
      signal: control.signal,
      model,
      tools: [readOffer, answerOffer],
      dispatch: () => {
        control.abort();
        return Promise.resolve('1 item');
      },
      onRefused: (refusal) => void refusals.push(refusal),
    });
    await run.catch(() => undefined);
    expect(refusals.filter((refusal) => refusal.reason === 'invalid-arguments')).toEqual([]);
  });
});
