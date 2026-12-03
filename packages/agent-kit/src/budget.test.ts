import { describe, expect, it } from 'vitest';
import { InvalidBudgetError, createRunBudget, createTurnBudget } from './budget.ts';

describe('creating a budget', () => {
  it.each([[-1], [1.5], [Number.NaN], [Number.POSITIVE_INFINITY]])('refuses a limit of %s', (limit) => {
    expect(() => createRunBudget({ toolCalls: limit })).toThrow(InvalidBudgetError);
    expect(() => createTurnBudget({ toolCalls: limit })).toThrow(InvalidBudgetError);
    expect(() => createRunBudget({}).beginTurn({ toolCalls: limit })).toThrow(InvalidBudgetError);
  });

  it('refuses a limit under an empty name and accepts a limit of zero', () => {
    expect(() => createTurnBudget({ '': 1 })).toThrow(InvalidBudgetError);
    expect(createTurnBudget({ toolCalls: 0 }).spend('toolCalls')).toEqual({ ok: false, reason: 'turn-limit', dimension: 'toolCalls' });
  });
});

describe('spending', () => {
  it('refuses a spend past the turn limit and past the run limit, each saying which', () => {
    const run = createRunBudget({ toolCalls: 3 });
    const first = run.beginTurn({ toolCalls: 2 });
    expect(first.spend('toolCalls')).toEqual({ ok: true });
    expect(first.spend('toolCalls')).toEqual({ ok: true });
    expect(first.spend('toolCalls')).toEqual({ ok: false, reason: 'turn-limit', dimension: 'toolCalls' });
    const second = run.beginTurn({ toolCalls: 5 });
    expect(second.spend('toolCalls')).toEqual({ ok: true });
    expect(second.spend('toolCalls')).toEqual({ ok: false, reason: 'run-limit', dimension: 'toolCalls' });
  });

  it('debits neither scope when either would refuse', () => {
    const run = createRunBudget({ rows: 5, pages: 10 });
    const turn = run.beginTurn({ rows: 3 });
    expect(turn.spend('rows', 4)).toEqual({ ok: false, reason: 'turn-limit', dimension: 'rows' });
    expect(run.beginTurn({}).spend('rows', 5)).toEqual({ ok: true });
    const other = run.beginTurn({ pages: 20 });
    expect(other.spend('pages', 11)).toEqual({ ok: false, reason: 'run-limit', dimension: 'pages' });
    expect(other.spend('pages', 10)).toEqual({ ok: true });
  });

  it('treats a dimension with no limit as unlimited in that scope', () => {
    const run = createRunBudget({});
    const turn = run.beginTurn({ pages: 1 });
    expect(turn.spend('rows', 1000)).toEqual({ ok: true });
    expect(turn.spend('pages')).toEqual({ ok: true });
    expect(turn.spend('pages')).toMatchObject({ ok: false, reason: 'turn-limit' });
  });

  it.each([[0], [-1], [1.5], [Number.NaN]])('refuses a spend of %s and debits nothing', (amount) => {
    const turn = createTurnBudget({ toolCalls: 1 });
    expect(turn.spend('toolCalls', amount)).toEqual({ ok: false, reason: 'invalid-spend', dimension: 'toolCalls' });
    expect(turn.spend('toolCalls')).toEqual({ ok: true });
  });

  it('refuses a spend under an empty name', () => {
    expect(createTurnBudget({}).spend('')).toEqual({ ok: false, reason: 'invalid-spend', dimension: '' });
  });
});
