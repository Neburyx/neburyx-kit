export interface AllowRule {
  readonly path: string;
  readonly entry: string;
}

export class AllowlistError extends Error {}

export function parseAllowlist(text: string): AllowRule[] {
  const rules: AllowRule[] = [];
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [path = '', entry = '', ...reason] = line.split('|').map((part) => part.trim());
    if (path === '' || entry === '' || reason.join('|').trim() === '') throw new AllowlistError(`allowlist line ${index + 1} needs "<path> | <entry> | <reason>"`);
    if (entry === '*') throw new AllowlistError(`allowlist line ${index + 1}: a wildcard entry is not allowed; list the file and the word`);
    rules.push({ path, entry: entry.toLowerCase() });
  }
  return rules;
}

export function isAllowed(rules: readonly AllowRule[], path: string, entry: string): boolean {
  return rules.some((rule) => rule.path === path && rule.entry === entry);
}
