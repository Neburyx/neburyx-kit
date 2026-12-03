export const REQUEST_EVERY_MS = 10;

/** A stand-in for a host's other requests: a handler scheduled every 10 ms on the main thread, counting how many ran. */
export function startRequests(): { readonly stop: () => { readonly handled: number } } {
  let handled = 0;
  const timer = setInterval(() => {
    handled += 1;
  }, REQUEST_EVERY_MS);
  return {
    stop: () => {
      clearInterval(timer);
      return { handled };
    },
  };
}
