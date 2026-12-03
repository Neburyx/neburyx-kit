import type { FailureCode, TokenUsage } from '@neburyx-kit/llm-runtime';

export const UNKNOWN_USAGE: TokenUsage = { state: 'unknown' };

const ERROR_TYPE = /^[A-Za-z_]{1,64}$/;
const UNRECOGNIZED = 'unrecognized';

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** What a failed call reports: the failure code, the status of the reply when one arrived, for a non-2xx status the API's error type or `unrecognized`, and `reason: 'redirect-refused'` when the service answered with a redirect (the code is `unreachable`). Nothing else: never the target of a redirect. */
export interface ProviderFailure {
  readonly code: FailureCode;
  readonly reason?: 'redirect-refused';
  readonly status?: number;
  readonly errorType?: string;
}

/** Known usage when the input and output counts are whole non-negative numbers, else unknown; a cache count that is not one is left out, and a stated zero stays zero. */
export function usageFromCounts(counts: { readonly input: unknown; readonly output: unknown; readonly cacheRead?: unknown; readonly cacheWrite?: unknown }): TokenUsage {
  const { input, output, cacheRead, cacheWrite } = counts;
  if (!isCount(input) || !isCount(output)) return UNKNOWN_USAGE;
  return { state: 'known', inputTokens: input, outputTokens: output, ...(isCount(cacheRead) ? { cacheReadTokens: cacheRead } : {}), ...(isCount(cacheWrite) ? { cacheWriteTokens: cacheWrite } : {}) };
}

/** The type an error body names, when it is a short word; anything else is `unrecognized`, so no text of the reply reaches a report. */
export function errorTypeOf(body: unknown): string {
  const type = isRecord(body) && isRecord(body['error']) ? body['error']['type'] : undefined;
  return typeof type === 'string' && ERROR_TYPE.test(type) ? type : UNRECOGNIZED;
}

export function codeOfStatus(status: number): FailureCode {
  if (status === 401 || status === 403) return 'rejected';
  if (status === 429) return 'rate-limited';
  return 'provider-error';
}

/** Hands a failure to the host's report. Whatever the report does or throws, the answer is unchanged. */
export function reportFailure(report: ((failure: ProviderFailure) => void) | undefined, failure: ProviderFailure): void {
  try {
    report?.(failure);
  } catch {
    // The report never changes the answer.
  }
}
