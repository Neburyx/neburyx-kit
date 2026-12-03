import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const testingDir = join(import.meta.dirname, 'testing');
const files = readdirSync(testingDir).filter((name) => name.endsWith('.ts'));
const importPattern = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** Every module specifier the shipped testing entry (and what it reaches inside this package) names. */
const specifiers = (): string[] => {
  const seen = new Set<string>();
  const queue = files.map((name) => join(testingDir, name));
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, 'utf8').matchAll(importPattern)) {
      const target = match[1];
      if (target?.startsWith('.') === true && target.endsWith('.ts')) queue.push(join(file, '..', target));
    }
  }
  return [...seen].flatMap((file) => [...readFileSync(file, 'utf8').matchAll(importPattern)].map((match) => match[1] ?? ''));
};

describe('the testing entry', () => {
  it('does not import the private fixture generator, directly or through the package', () => {
    const named = specifiers();
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => name.includes('graph-fixtures'))).toEqual([]);
  });
});
