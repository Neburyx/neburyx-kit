import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfiguration, scanText } from '@neburyx-kit/vocabulary-check';
import { describe, expect, it, vi } from 'vitest';
import { serializeFixtureSet } from './index.ts';
import { casesFor, PINNED_SEEDS } from './testing/support.ts';
import { generate } from './generate.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const toolDir = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(toolDir, '../..');
const read = (path: string): string => readFileSync(`${toolDir}${path}`, 'utf8');
const README = read('README.md');
const INDEX = read('src/index.ts');

const sourceFiles = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'testing') return [];
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

const isRealDate = (date: string): boolean => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

const SECTIONS = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed'];

/** The same rules as the repo-layout test applies to each package's changelog. */
const changelogProblems = (text: string): string[] => {
  const headings = text.split('\n').filter((line) => line.startsWith('#'));
  const problems: string[] = [];
  if (headings[0] !== '# Changelog') problems.push('the first heading must be "# Changelog"');
  if (headings[1] !== '## Unreleased') problems.push('the second heading must be "## Unreleased"');
  const releases = headings.filter((heading) => heading.startsWith('## ')).slice(1).map((heading) => heading.split(' - ')[0]);
  if (new Set(releases).size !== releases.length) problems.push('a release heading appears twice');
  for (const heading of headings.slice(2)) {
    const release = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?) - (\d{4}-\d{2}-\d{2})$/.exec(heading);
    const section = /^### (.+)$/.exec(heading);
    if (release !== null && !isRealDate(release[2] ?? '')) problems.push(`the date in "${heading}" is not a real date`);
    if (heading.startsWith('## ') && release === null) problems.push(`a release heading must be "## <version> - <date>", not "${heading}"`);
    else if (heading.startsWith('### ') && !SECTIONS.includes(section?.[1] ?? '')) problems.push(`a section must be one of ${SECTIONS.join(', ')}, not "${heading}"`);
    else if (!heading.startsWith('## ') && !heading.startsWith('### ')) problems.push(`unexpected heading "${heading}"`);
  }
  return problems;
};

const exportsOf = (source: string): string[] =>
  [...source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/gu)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim().replace(/^type\s+/u, '')).filter((name) => name !== ''));

describe('the documentation of the tool', () => {
  const section = README.slice(README.indexOf('## Exports'));
  const documented = [...section.matchAll(/^\| `([^`]+)` \|/gmu)].map((match) => match[1] ?? '');

  it('has an entry for every export and names no export that does not exist', () => {
    expect(documented.sort()).toEqual(exportsOf(INDEX).sort());
  });

  it('gives each export a line of text', () => {
    for (const name of exportsOf(INDEX)) expect(new RegExp(`^\\| \`${name}\` \\| (.{10,}) \\|$`, 'mu').test(section), name).toBe(true);
  });

  it('names no private ID, planning label or feature name', () => {
    expect(README).not.toMatch(/\bEP-\d|\bGA\d|\bS\d[a-z]\b|\bDD\d|\bB-\d{3}\b/u);
  });
});

describe('the changelog and the versioning link', () => {
  it('has a changelog that follows the repo rules', () => {
    expect(changelogProblems(read('CHANGELOG.md'))).toEqual([]);
  });

  it('names each broken rule', () => {
    const problems = changelogProblems('# Changes\n## Upcoming\n## 1.0 - soon\n### Tweaked\n## 1.0.0 - 2026-02-30\n## 1.0.0 - 2026-02-28\n');
    expect(problems).toHaveLength(6);
    expect(problems).toEqual(expect.arrayContaining(['a release heading appears twice', 'the date in "## 1.0.0 - 2026-02-30" is not a real date']));
    expect(changelogProblems('# Changelog\n## Unreleased\n### Added\n## 1.0.0 - 2026-02-28\n')).toEqual([]);
  });

  it('links to docs/versioning.md with a relative link that resolves to it', () => {
    const links = [...README.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((match) => match[1] ?? '');
    const target = resolve(repoRoot, 'docs/versioning.md');
    expect(existsSync(target)).toBe(true);
    expect(links.some((link) => !/^[a-z]+:/.test(link) && resolve(dirname(`${toolDir}README.md`), link) === target)).toBe(true);
  });
});

describe('the source of the tool', () => {
  it('reads no clock, random source or environment', () => {
    const files = sourceFiles(`${toolDir}src`);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(/Math\.random|\bDate\b|performance\.now|process\.env|crypto\.getRandomValues/u);
  });
});

describe('the generated output', () => {
  const configuration = loadConfiguration(repoRoot);

  it.each(PINNED_SEEDS)('holds no word of the domain word list for seed %i', (seed) => {
    expect(scanText('generated-set.json', serializeFixtureSet(generate(seed)), configuration)).toEqual([]);
    expect(casesFor(seed).length).toBeGreaterThan(0);
  });

  it('is seen by the scan: a listed word in a set would be reported', () => {
    expect(scanText('generated-set.json', `{"name":"${['acc', 'ount'].join('')}"}`, configuration)).not.toEqual([]);
  });
});
