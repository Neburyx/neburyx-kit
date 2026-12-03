import { MODEL_CALLS, READS, SEARCH_ENTITIES, TOOL_CALLS, createRunBudget, createTurnBudget, type Budget } from '@neburyx-kit/agent-kit';
import { createMemoryReader } from '@neburyx-kit/agent-kit/testing';
import type { Reader } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { THINGS, nodeOfThing, pageCoverage } from './fixture.ts';
import { createHost, fixtureReader } from './host.ts';
import { play } from './play.ts';
import { answer, elementCitation, search } from './script.ts';

const good = answer([{ text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] }]);
const uncited = answer([{ text: 'The thing item-1 has alpha red.', citations: [] }]);

describe('the turn limits', () => {
  it('tells the model when a second tool call passes the turn limit, offers only the final tool from then on and still lets the turn answer', async () => {
    const budget = createTurnBudget({ [TOOL_CALLS]: 1 });
    const { run, host } = await play([[search('alpha', 'red')], [search('alpha', 'blue')], [good]], { host: createHost({ budget }), budget });
    expect(run.end).toBe('answered');
    expect(run.offered.at(-1)).toEqual(['answer']);
    expect(run.offered[0]).toContain(SEARCH_ENTITIES);
    expect(host.answer.value()?.sentences).toHaveLength(1);
  });

  it('ends the turn as budget when the model-call limit refuses the next call', async () => {
    const budget = createTurnBudget({ [MODEL_CALLS]: 1 });
    const { run, host } = await play([[search('alpha', 'red')], [good]], { host: createHost({ budget }), budget });
    expect(run.end).toBe('budget');
    expect(host.answer.value()).toBeUndefined();
  });

  it('ends the turn as call-limit when the single allowed call offers the final tool only and its answer is refused', async () => {
    const { run, host } = await play([[uncited], [good]], { maxCalls: 1 });
    expect(run.offered).toEqual([['answer']]);
    expect(host.answer.value()).toBeUndefined();
    expect(run.end).toBe('call-limit');
  });
});

describe('the run limits', () => {
  it('refuses a read that would pass the run limit in the second turn, which began with the run remainder, and does not call the reader for it', async () => {
    const run = createRunBudget({ [READS]: 2 });
    const reader = fixtureReader();
    const first = await play([[search('alpha', 'red')]], { host: createHost({ reader, budget: run.beginTurn({ [READS]: 5 }) }) });
    expect(first.heard.join('\n')).toContain('status ok');
    const second = await play([[search('alpha', 'red')], [search('alpha', 'blue')]], { host: createHost({ reader, budget: run.beginTurn({ [READS]: 5 }) }) });
    expect(reader.log).toHaveLength(2);
    expect(second.heard.join('\n')).toContain('\\"code\\":\\"budget\\"');
    expect(second.host.budget.spend(READS, 1).ok).toBe(false);
  });
});

describe('the reads the dispatch charges', () => {
  it('spends one successful reads unit before each reader request of a two-page read, in order', async () => {
    const events: string[] = [];
    const real = createTurnBudget({});
    const budget: Budget = { ...real, spend: (dimension, amount) => { const result = real.spend(dimension, amount); if (dimension === READS && result.ok) events.push('spend'); return result; } };
    const pages = [{ elements: THINGS.slice(0, 2).map(nodeOfThing), coverage: pageCoverage() }, { elements: THINGS.slice(2).map(nodeOfThing), coverage: pageCoverage() }];
    const inner = createMemoryReader({ [SEARCH_ENTITIES]: () => ({ pages }) });
    const recording: Reader = { read: (request, signal) => { events.push('read'); return inner.read(request, signal); } };
    const { host } = await play([[search('alpha', 'red')]], { host: createHost({ reader: recording, budget }) });
    expect(events).toEqual(['spend', 'read', 'spend', 'read']);
    expect(host.evidence.evidence().elements).toHaveLength(THINGS.length);
  });
});

describe('a read that stops at the page limit', () => {
  it('shows the model the continuation and what was left out, and the second call reaches the reader with that continuation', async () => {
    const pages = Array.from({ length: 7 }, (_unused, index) => ({ elements: [nodeOfThing({ id: `item-${index + 10}`, alpha: 'red', beta: 'north' })], coverage: pageCoverage() }));
    const reader = createMemoryReader({ [SEARCH_ENTITIES]: () => ({ pages }) });
    const host = createHost({ reader });
    const rendered: string[] = [];
    const render = host.evidence.render;
    host.evidence.render = (result) => {
      const text = render(result);
      rendered.push(text);
      return text;
    };
    const next = { name: SEARCH_ENTITIES, args: { property: 'alpha', value: 'red', continuation: 'memory-5' } };
    await play([[search('alpha', 'red')], [next]], { host });
    expect(rendered[0]).toContain('continuation memory-5');
    expect(rendered[0]).toContain('omitted more-available');
    expect(reader.log).toHaveLength(7);
    expect(reader.log[5]?.continuation).toBe('memory-5');
    expect(rendered[1]).not.toContain('continuation');
  });
});
