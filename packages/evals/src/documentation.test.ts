import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const README = read('../README.md');
const INDEX = read('./index.ts');
const TESTING = read('./testing/index.ts');

const exportsOf = (source: string): string[] =>
  [...source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/gu)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim().replace(/^type\s+/u, '')).filter((name) => name !== ''));

const section = (): string => README.slice(README.indexOf('## Exports'));
const testingSection = (): string => README.slice(README.indexOf('## Testing entry'), README.indexOf('## Exports'));
const testingExports = (): string[] => [...exportsOf(TESTING), ...[...TESTING.matchAll(/export\s+(?:const|function)\s+(\w+)/gu)].map((match) => match[1] ?? '')];

describe('the documentation of the package', () => {
  it('has an entry for every export and names no export that does not exist', () => {
    const documented = [...section().matchAll(/^\| `([^`]+)` \|/gmu)].map((match) => match[1] ?? '');
    expect(documented.sort()).toEqual(exportsOf(INDEX).sort());
  });

  it('documents every export of the testing entry and no other', () => {
    const documented = [...testingSection().matchAll(/^\| `([^`]+)` \|/gmu)].map((match) => match[1] ?? '');
    expect(documented.sort()).toEqual(testingExports().sort());
  });

  it('gives each export a line of text', () => {
    for (const name of exportsOf(INDEX)) {
      const row = new RegExp(`^\\| \`${name}\` \\| (.*) \\|$`, 'mu').exec(section());
      expect(row?.[1]?.length ?? 0, name).toBeGreaterThan(10);
    }
  });

  it('names no private ID, planning label or feature name', () => {
    expect(README).not.toMatch(/\bEP-\d|\bGA\d|\bS\d[a-z]\b|\bDD\d|\bDE\d|\bB-\d{3}\b/u);
  });
});

describe('the metadata of the package', () => {
  const manifest: { name: string; private?: boolean; license: string; dependencies: Record<string, string>; exports: Record<string, string> } = JSON.parse(read('../package.json'));

  it('is named for the scope, licensed Apache-2.0 and depends on contracts and zod only at run time', () => {
    expect(manifest.name).toBe('@neburyx-kit/evals');
    expect(manifest.license).toBe('Apache-2.0');
    expect(Object.keys(manifest.dependencies).sort()).toEqual(['@neburyx-kit/contracts', 'zod']);
    expect(Object.keys(manifest.exports)).toEqual(['.', './testing']);
  });

  it('keeps test support out of the build', () => {
    expect(JSON.parse(read('../tsconfig.build.json')).exclude).toEqual(expect.arrayContaining(['src/testing/**', 'src/**/*.test.ts']));
  });
});
