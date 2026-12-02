export interface Finding {
  readonly line: number;
  readonly entry: string;
}

const TOKEN_RUN = /[A-Za-z0-9_-]+/g;
const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;

const ENTRY_FORMAT = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

export class WordListError extends Error {}

export function parseWordList(text: string): string[] {
  const entries: string[] = [];
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (!ENTRY_FORMAT.test(line)) throw new WordListError(`word list line ${index + 1} is not a lower-case word or an underscore-joined identifier`);
    entries.push(line);
  }
  return entries;
}

export function splitIdentifier(run: string): string[] {
  return run
    .split(/[_-]+/)
    .flatMap((part) => part.split(CAMEL_BOUNDARY))
    .filter((part) => part !== '')
    .map((part) => part.toLowerCase());
}

function containsSequence(tokens: readonly string[], sequence: readonly string[]): boolean {
  for (let start = 0; start + sequence.length <= tokens.length; start++) {
    if (sequence.every((word, offset) => tokens[start + offset] === word)) return true;
  }
  return false;
}

export function findWordsInLine(line: string, entries: readonly string[]): string[] {
  const found = new Set<string>();
  for (const run of line.match(TOKEN_RUN) ?? []) {
    const tokens = splitIdentifier(run);
    for (const entry of entries) {
      if (containsSequence(tokens, entry.split('_'))) found.add(entry);
    }
  }
  return [...found];
}

export function findWords(text: string, entries: readonly string[]): Finding[] {
  return text.split('\n').flatMap((line, index) => findWordsInLine(line, entries).map((entry) => ({ line: index + 1, entry })));
}
