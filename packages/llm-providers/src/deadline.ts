export const EXPIRED: unique symbol = Symbol('expired');

export interface Deadline {
  readonly signal: AbortSignal;
  readonly expired: Promise<typeof EXPIRED>;
  stop: () => void;
}

/** One deadline over a whole call: the timer and the caller's signal both abort it. A signal that is already aborted ends it at once. */
export function startDeadline(timeoutMs: number, caller: AbortSignal): Deadline {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  // Listening before any abort, so that `expired` settles for a signal that is already aborted too.
  const expired = new Promise<typeof EXPIRED>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(EXPIRED), { once: true });
  });
  const timer = setTimeout(abort, timeoutMs);
  if (caller.aborted) abort();
  else caller.addEventListener('abort', abort, { once: true });
  return {
    signal: controller.signal,
    expired,
    stop: () => {
      clearTimeout(timer);
      caller.removeEventListener('abort', abort);
    },
  };
}
