import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { STARTER_TOOLS } from './support/starter-tools.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const read = (path: string): string => readFileSync(path, 'utf8');

/** The path of an entry's source file relative to `src/`, as a documentation test writes it. */
const literalFor = (source: string): string => (source.startsWith('./src/') ? `./${source.slice('./src/'.length)}` : source);

const holdsLiteral = (text: string, path: string): boolean => text.includes(`'${path}'`) || text.includes(`"${path}"`);

/**
 * Every gap in the export documentation of the packages under `packagesDir`: a package with no
 * `src/documentation.test.ts`, or whose test does not hold, as a string literal, the path of the
 * README or of the source file of one entry its manifest lists.
 */
export function documentationGaps(packagesDir: string): string[] {
  const gaps: string[] = [];
  for (const name of readdirSync(packagesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    const dir = join(packagesDir, name);
    const manifestPath = join(dir, 'package.json');
    if (!existsSync(manifestPath)) {
      gaps.push(`${name}: no package.json`);
      continue;
    }
    const manifest = JSON.parse(read(manifestPath)) as { exports?: Record<string, string> };
    const testPath = join(dir, 'src', 'documentation.test.ts');
    if (!existsSync(testPath)) {
      gaps.push(`${name}: no src/documentation.test.ts`);
      continue;
    }
    const text = read(testPath);
    if (!holdsLiteral(text, '../README.md') && !holdsLiteral(text, 'README.md')) gaps.push(`${name}: its documentation test does not read README.md`);
    for (const [entry, source] of Object.entries(manifest.exports ?? {})) {
      if (!holdsLiteral(text, literalFor(source))) gaps.push(`${name}: its documentation test does not read the entry ${entry} (${literalFor(source)})`);
    }
  }
  return gaps;
}

/** The starter tool names that are not in code font in the `agent-kit` README. */
export function missingStarterNames(readme: string): string[] {
  return STARTER_TOOLS.filter((tool) => !readme.includes(`\`${tool}\``));
}

const scratch = mkdtempSync(join(tmpdir(), 'export-documentation-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Writes the files of one package into a folder of its own and returns the `packages` folder that holds it. */
const plant = (name: string, files: Record<string, string>): string => {
  const dir = mkdtempSync(join(scratch, 'case-'));
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, name, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
};

const MANIFEST = JSON.stringify({ exports: { '.': './src/index.ts', './testing': './src/testing/index.ts' } });
const FULL_TEST = "const a = '../README.md'; const b = './index.ts'; const c = './testing/index.ts';";

describe('the planted packages', () => {
  it('reports a package with no documentation test', () => {
    const dir = plant('nodoc', { 'package.json': MANIFEST });
    expect(documentationGaps(dir)).toEqual(['nodoc: no src/documentation.test.ts']);
  });

  it('reports a documentation test that skips the testing entry, naming package and entry', () => {
    const dir = plant('skips', { 'package.json': MANIFEST, 'src/documentation.test.ts': "const a = '../README.md'; const b = './index.ts';" });
    expect(documentationGaps(dir)).toEqual(['skips: its documentation test does not read the entry ./testing (./testing/index.ts)']);
  });

  it('reports a documentation test that does not read the README', () => {
    const dir = plant('noreadme', { 'package.json': MANIFEST, 'src/documentation.test.ts': "const b = './index.ts'; const c = './testing/index.ts';" });
    expect(documentationGaps(dir)).toEqual(['noreadme: its documentation test does not read README.md']);
  });

  it('reports a folder with no package.json', () => {
    const dir = plant('nomanifest', { 'src/documentation.test.ts': FULL_TEST });
    expect(documentationGaps(dir)).toEqual(['nomanifest: no package.json']);
  });

  it('accepts a complete documentation test', () => {
    const dir = plant('whole', { 'package.json': MANIFEST, 'src/documentation.test.ts': FULL_TEST });
    expect(documentationGaps(dir)).toEqual([]);
  });

  it('reports a starter tool name that is missing or not in code font', () => {
    expect(missingStarterNames('`expand` `get_elements`')).toContain('rank_and_group');
    expect(missingStarterNames(STARTER_TOOLS.map((tool) => (tool === 'find_paths' ? tool : `\`${tool}\``)).join(' '))).toEqual(['find_paths']);
  });
});

describe('the real packages', () => {
  it('has a documentation test that reads the README and every entry of every package', () => {
    expect(readdirSync(join(repoRoot, 'packages')).length).toBeGreaterThan(0);
    expect(documentationGaps(join(repoRoot, 'packages'))).toEqual([]);
  });

  it('names the nine starter tools in code font in the agent-kit README', () => {
    expect(missingStarterNames(read(join(repoRoot, 'packages', 'agent-kit', 'README.md')))).toEqual([]);
  });
});
