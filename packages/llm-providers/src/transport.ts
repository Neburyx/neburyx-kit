/** The fetch the SDK clients use: a redirect is an error, so a call never leaves the host's destination. */
export const fetchWithoutRedirect: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' });
