import { describe, expect, it } from 'vitest';
import { isAllowed, parseAllowlist } from './allowlist.ts';

describe('the allowlist', () => {
  it('allows the listed entry for the listed file only', () => {
    const rules = parseAllowlist('docs/a.md | word | a neutral use');
    expect(isAllowed(rules, 'docs/a.md', 'word')).toBe(true);
    expect(isAllowed(rules, 'docs/b.md', 'word')).toBe(false);
    expect(isAllowed(rules, 'docs/a.md', 'other')).toBe(false);
  });

  it('refuses a wildcard entry', () => {
    expect(() => parseAllowlist('docs/a.md | * | a reason')).toThrow(/wildcard/);
  });

  it('refuses a line without a reason', () => {
    expect(() => parseAllowlist('docs/a.md | word')).toThrow(/needs/);
    expect(() => parseAllowlist('docs/a.md | word | ')).toThrow(/needs/);
  });

  it('ignores comments and blank lines', () => {
    expect(parseAllowlist('# note\n\n')).toEqual([]);
  });
});
