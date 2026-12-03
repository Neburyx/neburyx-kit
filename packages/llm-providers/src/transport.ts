const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CAUSE_DEPTH = 4;

/** A redirect that was refused. It holds no target, query or credential. */
export class RedirectRefusedError extends Error {
  override readonly name = 'RedirectRefusedError';
  readonly code = 'redirect-refused';
  constructor() {
    super('a redirect was refused');
  }
}

/** Whether the error, or a cause a few levels down, is a refused redirect: the SDK clients wrap what the fetch threw. */
export function isRedirectRefusal(error: unknown): boolean {
  let held: unknown = error;
  for (let depth = 0; depth <= CAUSE_DEPTH && held instanceof Error; depth += 1) {
    if (held instanceof RedirectRefusedError) return true;
    held = held.cause;
  }
  return false;
}

/** The fetch the SDK clients use: a redirect is refused, so a call never leaves the host's destination. */
export const fetchWithoutRedirect: typeof fetch = async (input, init) => {
  const response = await fetch(input, { ...init, redirect: 'manual' });
  if (!REDIRECT_STATUSES.has(response.status)) return response;
  // The body is dropped only to free the connection; a cancel that fails must not hide the refusal thrown next.
  await response.body?.cancel().catch(() => undefined);
  throw new RedirectRefusedError();
};
