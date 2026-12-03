import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const README = read('../README.md');
const INDEX = read('./index.ts');

const exportsOf = (source: string): string[] =>
  [...source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/gu)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim().replace(/^type\s+/u, '')).filter((name) => name !== ''));

const documented = (): string[] => {
  const section = README.slice(README.indexOf('## Exports'), README.indexOf('## Line conventions'));
  return [...section.matchAll(/^\| `([^`]+)` \|/gmu)].map((match) => match[1] ?? '');
};

describe('the documentation of the package', () => {
  it('has an entry for every export and names no export that does not exist', () => {
    const exported = exportsOf(INDEX).sort();
    expect(exported.length).toBeGreaterThan(30);
    expect(documented().sort()).toEqual(exported);
  });

  it('gives each export a line of text', () => {
    const section = README.slice(README.indexOf('## Exports'), README.indexOf('## Line conventions'));
    for (const name of exportsOf(INDEX)) {
      const row = new RegExp(`^\\| \`${name}\` \\| (.*) \\|$`, 'mu').exec(section);
      expect(row?.[1]?.length ?? 0, name).toBeGreaterThan(10);
    }
  });

  it('holds the fixed words of every reason', () => {
    for (const [, words] of read('./removal-note.ts').matchAll(/^  \w+: '(.*)',$/gmu)) expect(README).toContain((words ?? '').replaceAll('|', '\\|'));
  });

  it('names no private ID, planning label, feature name or defect id', () => {
    expect(README).not.toMatch(/\bEP-\d|\bGA\d|\bS\d[a-z]\b|\bDD\d|\bB-\d{3}\b|\bP\d\b/u);
  });

  it('states the number forms it reads, the forms it does not and the rule of a count phrase, and no longer the rules that were replaced', () => {
    expect(README).toContain('digits of any script');
    expect(README).toContain('a half sign (`½`), Roman numerals');
    expect(README).toContain('must lie inside an occurrence of the phrase, by position');
    expect(README).toContain('Known limits of the reading');
    expect(README).not.toContain('digits followed by a scale word are judged as the digits alone');
    expect(README).not.toContain('One copy of the phrase in a sentence excuses every occurrence');
    expect(README).not.toContain('digits of other scripts (Arabic-Indic, full-width), number words with a scale word');
  });
});

describe('the metadata of the package', () => {
  const meta: unknown = JSON.parse(read('../package.json'));
  const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {});

  it('is a private, Apache-2.0, ESM package under the kit scope that depends on the contracts alone', () => {
    const pkg = record(meta);
    expect(pkg['name']).toBe('@neburyx-kit/grounded-answers');
    expect(pkg['license']).toBe('Apache-2.0');
    expect(pkg['type']).toBe('module');
    expect(pkg['private']).toBe(true);
    expect(Object.keys(record(pkg['dependencies']))).toEqual(['@neburyx-kit/contracts']);
    expect(record(pkg['exports'])).toEqual({ '.': './src/index.ts' });
  });
});
