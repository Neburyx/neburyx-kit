import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { describe, expect, it } from 'vitest';
import { SUPERSEDED_TEXT, runAgent, type AgentControl, type ToolDispatch } from './index.ts';
import { answerOffer, baseOptions, callingTools, controlOf, loggingDispatch, readOffer, recordedModel } from '../test-support/loop-fixtures.ts';

const tools = [readOffer, answerOffer];
/** A dispatch that ends the turn when the answer is given, as a host's checked answer does. */
const stoppingAt = (control: AgentControl): ToolDispatch => (request) => {
  if (request.name === 'answer') control.stop = true;
  return Promise.resolve(request.name === 'answer' ? 'Checked.' : '1 item');
};

describe('a request that does not fit', () => {
  const fitsThree = (request: { readonly messages: readonly string[] }): boolean => request.messages.length <= 3;

  it('ends the turn before the call when every request is refused: no model call, refused, no call counted', async () => {
    let received = 0;
    const model = fakeModel().respond(() => {
      received += 1;
      return new AIMessage('never asked');
    });
    const control = controlOf();
    const run = await runAgent({ ...baseOptions(control), model, tools, dispatch: loggingDispatch([]), beforeCall: () => false });
    expect(received).toBe(0);
    expect(run).toMatchObject({ refused: true, modelCalls: 0 });
    expect(control.calls).toBe(0);
  });

  it('is sent without the newest reads, the oldest kept, with the final tool only, and the caller is told how many reads stay before it is sent', async () => {
    const { model, sent } = recordedModel([callingTools(['read_items'], 'c1'), callingTools(['read_items'], 'c2'), callingTools(['answer'], 'c3'), new AIMessage('Done.')]);
    const control = controlOf();
    const takenBack: number[] = [];
    const run = await runAgent({ ...baseOptions(control), model, tools, dispatch: stoppingAt(control), beforeCall: fitsThree, onTrim: (count) => takenBack.push(count) });
    expect(run.trimmed).toBe(true);
    expect(run.refused).toBe(false);
    expect(takenBack).toEqual([1]);
    expect(sent.map((call) => call.tools)).toEqual([['answer', 'read_items'], ['answer', 'read_items'], ['answer']]);
    expect(sent.map((call) => call.messages)).toEqual([2, 4, 4]);
  });

  it('is sent whole, with the final tool only, when that alone makes it fit: no read is taken back', async () => {
    const { model } = recordedModel([callingTools(['read_items'], 'c1'), callingTools(['read_items'], 'c2'), callingTools(['answer'], 'c3'), new AIMessage('Done.')]);
    const control = controlOf();
    const takenBack: number[] = [];
    const run = await runAgent({ ...baseOptions(control), model, tools, dispatch: stoppingAt(control), beforeCall: (request) => request.tools.split('\n').length <= 1 || fitsThree(request), onTrim: (count) => takenBack.push(count) });
    expect(run.trimmed).toBe(false);
    expect(takenBack).toEqual([]);
  });

  it('tells how many reads stay whatever the reply left out held (a parallel pair, a name that did not run), counts a second trim by the same figure', async () => {
    const run = async (replies: AIMessage[], maxCalls: number): Promise<number[]> => {
      const { model } = recordedModel(replies);
      const control = controlOf();
      const told: number[] = [];
      await runAgent({ ...baseOptions(control), maxCalls, model, tools, dispatch: stoppingAt(control), beforeCall: fitsThree, onTrim: (kept) => told.push(kept) });
      return told;
    };
    expect(await run([callingTools(['read_items'], 'p1'), callingTools(['read_items', 'read_items'], 'p2'), callingTools(['answer'], 'p3'), new AIMessage('Done.')], 6)).toEqual([1]);
    expect(await run([callingTools(['read_items'], 'm1'), callingTools(['read_items', 'write_file'], 'm2'), callingTools(['answer'], 'm3'), new AIMessage('Done.')], 6)).toEqual([1]);
    const again = await run([callingTools(['read_items'], 'd1'), callingTools(['read_items'], 'd2'), callingTools(['read_items'], 'd3'), callingTools(['answer'], 'd4'), new AIMessage('Done.')], 8);
    expect(again.length).toBeGreaterThan(0);
    expect(new Set(again)).toEqual(new Set([1]));
  });

  it('never leaves out an answer: the turn ends refused when the newest group is the answer', async () => {
    const { model } = recordedModel([callingTools(['read_items'], 'a1'), callingTools(['answer'], 'a2'), callingTools(['answer'], 'a3'), new AIMessage('Done.')]);
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: loggingDispatch([]), beforeCall: fitsThree });
    expect(run.refused).toBe(true);
    expect(run.trimmed).toBe(false);
  });

  it('ends the turn refused and makes no model call for the request when not even the first read fits', async () => {
    const { model, sent } = recordedModel([callingTools(['read_items'], 'c1'), callingTools(['answer'], 'c2'), new AIMessage('Done.')]);
    const run = await runAgent({ ...baseOptions(controlOf()), model, tools, dispatch: loggingDispatch([]), beforeCall: (request) => request.messages.length <= 1 });
    expect(run.refused).toBe(true);
    expect(run.trimmed).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe('a request that would not fit and holds earlier results the newest one repeats in full', () => {
  /** A turn of reads that give these results in order, then an answer; what each model request held of the results and the tools it offered. */
  const runWith = async (results: string[], fits: (results: readonly string[], tools: string) => boolean) => {
    const { model, sent } = recordedModel([...results.map((_result, index) => callingTools(['read_items'], `r${index}`)), callingTools(['answer'], 'a1'), new AIMessage('Done.')]);
    const control = controlOf();
    const waiting = [...results];
    const dispatch: ToolDispatch = (request) => {
      if (request.name === 'answer') control.stop = true;
      return Promise.resolve(request.name === 'answer' ? 'Checked.' : (waiting.shift() ?? ''));
    };
    const takenBack: number[] = [];
    const run = await runAgent({ ...baseOptions(control), maxCalls: 8, model, tools, dispatch, beforeCall: (request) => fits(request.messages.slice(1).filter((text) => text !== ''), request.tools), onTrim: (kept) => takenBack.push(kept) });
    return { run, sent, takenBack };
  };
  const size = (messages: readonly string[]): number => messages.join('').length;
  const line = (letter: string) => letter.repeat(100);
  const first = [line('a'), line('b')].join('\n');
  const second = [line('a'), line('b'), line('c')].join('\n');

  it('replaces the earlier result by a note that says its lines are repeated below, keeps every tool, takes no read back and counts the result', async () => {
    const { run, sent, takenBack } = await runWith([first, second], (messages) => size(messages) < 450);
    expect(sent.at(-1)).toMatchObject({ tools: ['answer', 'read_items'], results: [SUPERSEDED_TEXT, second] });
    expect(run).toMatchObject({ trimmed: false, refused: false, stubbed: 1 });
    expect(takenBack).toEqual([]);
  });

  it('changes nothing when everything fits, although the newest result repeats the earlier one', async () => {
    const { run, sent } = await runWith([first, second], () => true);
    expect(sent.at(-1)?.results).toEqual([first, second]);
    expect(run.stubbed).toBe(0);
  });

  it.each([
    ['one line differs', [line('a'), line('B'), line('c')].join('\n')],
    ['one line is only a part of a line of the newest', [line('a'), line('b') + 'more', line('c')].join('\n')],
    ['as many lines are held, but not the same ones', [line('c'), line('d'), line('e')].join('\n')],
  ])('keeps an earlier result whole when %s, and leaves out the newest read', async (_name, newest) => {
    const { run, sent, takenBack } = await runWith([first, newest], (messages) => size(messages) < 450);
    expect(sent.at(-1)?.results).toEqual([first]);
    expect(run).toMatchObject({ trimmed: true, stubbed: 0 });
    expect(takenBack).toEqual([1]);
  });

  it('offers the final tool only when that is still needed after the note, and takes no read back', async () => {
    const { run, sent } = await runWith([first, second], (messages, offered) => size(messages) < 450 && (size(messages) < 300 || offered.split('\n').length <= 1));
    expect(sent.at(-1)).toMatchObject({ tools: ['answer'], results: [SUPERSEDED_TEXT, second] });
    expect(run).toMatchObject({ trimmed: false, stubbed: 1 });
  });

  it('never points at lines that were left out: with the newest read dropped, the note stands only against the newest one that stays', async () => {
    const third = [second, line('d'), line('e'), line('f'), line('g')].join('\n');
    const { run, sent, takenBack } = await runWith([first, second, third], (messages) => size(messages) < 450);
    expect(sent.at(-1)?.results).toEqual([SUPERSEDED_TEXT, second]);
    expect(run).toMatchObject({ trimmed: true, stubbed: 1 });
    expect(takenBack).toEqual([2]);
  });
});
