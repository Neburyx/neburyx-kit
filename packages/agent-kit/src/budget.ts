/** The two dimensions the loop spends itself, named neutrally; a host may spend any other name from its dispatch. */
export const MODEL_CALLS = 'modelCalls';
export const TOOL_CALLS = 'toolCalls';

export type BudgetLimits = Readonly<Record<string, number>>;

/** Why a spend was refused: the turn's limit, the run's limit, or a spend that is not a name and a positive whole number. */
export type SpendResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'turn-limit' | 'run-limit' | 'invalid-spend'; readonly dimension: string };

export interface Budget {
  /** Debits `amount` (default 1) of a dimension from the turn and from the run it belongs to, or debits nothing and says why. A dimension with no limit in a scope is unlimited in that scope. */
  spend(dimension: string, amount?: number): SpendResult;
}

export interface RunBudget extends Budget {
  /** A budget for one turn (one `runAgent` call) with its own limits; what it spends is also debited from this run. */
  beginTurn(limits?: BudgetLimits): Budget;
}

/** A limit that is not a whole number of at least zero, or a dimension with an empty name. */
export class InvalidBudgetError extends Error {
  readonly dimension: string;

  constructor(dimension: string) {
    super('a budget limit must be a whole number of at least zero, under a non-empty name');
    this.dimension = dimension;
  }
}

interface Scope {
  readonly limits: ReadonlyMap<string, number>;
  readonly used: Map<string, number>;
}

function scopeOf(limits: BudgetLimits): Scope {
  const held = new Map<string, number>();
  for (const [dimension, limit] of Object.entries(limits)) {
    if (dimension === '' || !Number.isInteger(limit) || limit < 0) throw new InvalidBudgetError(dimension);
    held.set(dimension, limit);
  }
  return { limits: held, used: new Map() };
}

const wouldPass = (scope: Scope, dimension: string, amount: number): boolean => {
  const limit = scope.limits.get(dimension);
  return limit !== undefined && (scope.used.get(dimension) ?? 0) + amount > limit;
};

const debit = (scope: Scope, dimension: string, amount: number): void => {
  if (scope.limits.has(dimension)) scope.used.set(dimension, (scope.used.get(dimension) ?? 0) + amount);
};

function spendFrom(dimension: string, amount: number, turn: Scope, run: Scope | undefined): SpendResult {
  if (dimension === '' || !Number.isInteger(amount) || amount < 1) return { ok: false, reason: 'invalid-spend', dimension };
  if (wouldPass(turn, dimension, amount)) return { ok: false, reason: 'turn-limit', dimension };
  if (run !== undefined && wouldPass(run, dimension, amount)) return { ok: false, reason: 'run-limit', dimension };
  debit(turn, dimension, amount);
  if (run !== undefined) debit(run, dimension, amount);
  return { ok: true };
}

/** A budget for one turn with no run behind it. */
export function createTurnBudget(limits: BudgetLimits): Budget {
  const turn = scopeOf(limits);
  return { spend: (dimension, amount = 1) => spendFrom(dimension, amount, turn, undefined) };
}

/** A budget for a run that several turns spend from. Creating it with a bad limit throws `InvalidBudgetError`. */
export function createRunBudget(limits: BudgetLimits): RunBudget {
  const run = scopeOf(limits);
  const own = { limits: new Map<string, number>(), used: new Map<string, number>() };
  return {
    spend: (dimension, amount = 1) => spendFrom(dimension, amount, own, run),
    beginTurn(turnLimits = {}) {
      const turn = scopeOf(turnLimits);
      return { spend: (dimension, amount = 1) => spendFrom(dimension, amount, turn, run) };
    },
  };
}
