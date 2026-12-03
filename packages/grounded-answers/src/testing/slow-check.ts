import { exit } from 'node:process';

export function slow(input: { readonly ms: number }): { readonly echoed: number } {
  const until = Date.now() + input.ms;
  while (Date.now() < until);
  return { echoed: input.ms };
}

export function fails(): never {
  throw new Error('the check failed');
}

export function never(): never {
  for (;;);
}

export function endsItsThread(): never {
  exit(0);
}

export function malformedReason(): unknown {
  return { kept: [], removed: 1, rejected: [{ text: 'A sentence.', reason: 'not-a-reason' }], keysStripped: 0, keysRemoved: 0, verdictFound: false };
}

export function malformedCount(): unknown {
  return { kept: [], removed: 2, rejected: [{ text: 'A sentence.', reason: 'citation' }], keysStripped: 0, keysRemoved: 0, verdictFound: false };
}

export const notAFunction = 1;
