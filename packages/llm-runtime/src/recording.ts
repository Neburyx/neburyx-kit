import type { ReplayAnswer } from './replay.ts';
import type { ModelAnswer, ModelRequest, TextModel } from './text-model.ts';

/** Thrown by the model of a recording run when a call would pass the budget. It is never made. */
export class BudgetReached extends Error {}

export interface Usage {
  readonly calls: number;
  readonly failed: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** Calls whose answer did not state its token counts. */
  readonly withoutCounts: number;
  /** The median and the 95th percentile (nearest rank) of the time of a call in milliseconds, 0 when no call was made. */
  readonly medianMs: number;
  readonly p95Ms: number;
}

export interface Recording {
  readonly model: TextModel;
  readonly answers: () => ReadonlyMap<string, ReplayAnswer>;
  readonly usage: () => Usage;
}

/** The value at the given share of the sorted times by nearest rank; 0 for none. */
export function percentileOf(times: readonly number[], share: number): number {
  if (times.length === 0) return 0;
  const sorted = [...times].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
}

/**
 * Wraps a text model for a recording run: every call is counted before it is made and never passes the budget, and the answer to each question is kept in the form a replay reads.
 * The request is never kept beyond the question that is its key. `now` gives milliseconds and is the only clock the run reads.
 */
export function recordingModel(inner: TextModel, budget: number, now: () => number): Recording {
  const answers = new Map<string, ReplayAnswer>();
  const total = { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, withoutCounts: 0 };
  const times: number[] = [];
  return {
    answers: () => answers,
    usage: () => ({ ...total, medianMs: percentileOf(times, 0.5), p95Ms: percentileOf(times, 0.95) }),
    model: {
      async complete(request: ModelRequest, signal: AbortSignal): Promise<ModelAnswer> {
        if (total.calls >= budget) throw new BudgetReached('the budget is reached');
        total.calls += 1;
        let answer: ModelAnswer;
        const started = now();
        try {
          answer = await inner.complete(request, signal);
          times.push(Math.max(0, now() - started));
        } catch (error) {
          times.push(Math.max(0, now() - started));
          total.failed += 1;
          total.withoutCounts += 1;
          answers.set(request.values, { failure: 'provider-error' });
          throw error;
        }
        if (answer.status === 'ok') answers.set(request.values, { reply: answer.text });
        else if (answer.status === 'refused') answers.set(request.values, { declined: true });
        else {
          total.failed += 1;
          answers.set(request.values, { failure: answer.code });
        }
        if (answer.usage?.state === 'known') {
          total.inputTokens += answer.usage.inputTokens;
          total.outputTokens += answer.usage.outputTokens;
          total.cacheReadTokens += answer.usage.cacheReadTokens ?? 0;
          total.cacheWriteTokens += answer.usage.cacheWriteTokens ?? 0;
        } else total.withoutCounts += 1;
        return answer;
      },
    },
  };
}
