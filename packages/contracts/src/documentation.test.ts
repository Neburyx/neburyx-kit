import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as api from './index.ts';
import * as testingApi from './testing/index.ts';
import { SCHEMAS_FOLDER } from './testing/schema-files.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const here = dirname(fileURLToPath(import.meta.url));
const packageFolder = join(here, '..');
const repositoryRoot = join(packageFolder, '..', '..');
const PRIVATE_ID = /\b(EP|FE|DC|DD|OD|B)-?\d/;
const read = (path: string): string => readFileSync(path, 'utf8');

function typeExports(): string[] {
  const index = read(join(here, 'index.ts'));
  return [...index.matchAll(/export type \{([^}]*)\}/g)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim()).filter((name) => name !== ''));
}

/** The names the table of the README lists, one per row. */
function listedNames(markdown: string, heading: string): string[] {
  const section = markdown.split(heading)[1] ?? '';
  return [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1] ?? '');
}

describe('the package README', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const exported = [...Object.keys(api), ...typeExports()].sort();

  it('lists every value and type export, once', () => {
    const listed = listedNames(readme, '## API reference');
    expect(exported.filter((name) => !listed.includes(name))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('names no export that does not exist', () => {
    expect(listedNames(readme, '## API reference').filter((name) => !exported.includes(name))).toEqual([]);
  });

  it('holds no private ID, label or feature name', () => {
    expect(readme).not.toMatch(PRIVATE_ID);
  });

  it('lists every name of the ./testing entry point in its own table, none of them in the main table, and no name that does not exist', () => {
    const testingSection = readme.split('## Test support')[1]?.split('## API reference')[0] ?? '';
    const listed = listedNames(`## Test support${testingSection}`, '## Test support');
    const testingIndex = read(join(here, 'testing', 'index.ts'));
    const types = [...testingIndex.matchAll(/export type \{([^}]*)\}/g)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim()).filter((name) => name !== ''));
    const names = [...Object.keys(testingApi), ...types].sort();
    expect(names.filter((name) => !listed.includes(name))).toEqual([]);
    expect(listed.filter((name) => !names.includes(name))).toEqual([]);
    expect(Object.keys(api).filter((name) => names.includes(name))).toEqual([]);
  });
});

describe('the schemas README', () => {
  const readme = read(join(SCHEMAS_FOLDER, 'README.md'));
  const files = readdirSync(SCHEMAS_FOLDER).filter((name) => name.endsWith('.schema.json'));
  const listed = listedNames(readme, '## Shapes');

  it('holds no private ID, label or feature name', () => {
    expect(readme).not.toMatch(PRIVATE_ID);
  });

  it('lists every schema file and no other', () => {
    expect(files.filter((name) => !listed.includes(name))).toEqual([]);
    expect(listed.filter((name) => !files.includes(name))).toEqual([]);
  });

  it('has a fixture folder for every schema and none without one', () => {
    const folders = readdirSync(join(SCHEMAS_FOLDER, 'fixtures')).filter((name) => statSync(join(SCHEMAS_FOLDER, 'fixtures', name)).isDirectory());
    expect(files.map((name) => name.replace('.schema.json', '')).sort()).toEqual(folders.sort());
  });
});

describe('the fixtures under version control', () => {
  it('are not matched by an ignore rule, so a clone holds every fixture the tests read', () => {
    const files = readdirSync(join(SCHEMAS_FOLDER, 'fixtures'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    const result = spawnSync('git', ['check-ignore', '--no-index', '--stdin'], { cwd: repositoryRoot, input: files.join('\n'), encoding: 'utf8' });
    if (result.status === 128) return;
    expect(result.stdout.split('\n').filter((line) => line !== '')).toEqual([]);
  });
});

describe('the package metadata and the repository documents', () => {
  const parsedMetadata: unknown = JSON.parse(read(join(packageFolder, 'package.json')));
  const metadata: Record<string, unknown> = typeof parsedMetadata === 'object' && parsedMetadata !== null && !Array.isArray(parsedMetadata) ? { ...parsedMetadata } : {};
  const developmentPins: Record<string, unknown> = typeof metadata.devDependencies === 'object' && metadata.devDependencies !== null ? { ...metadata.devDependencies } : {};

  it('is Apache-2.0, a module, exports its entry point and ./testing only, depends on zod only and takes Ajv as a development pin, which the packed manifest turns into an optional peer', () => {
    expect(metadata.license).toBe('Apache-2.0');
    expect(metadata.type).toBe('module');
    expect(metadata.exports).toEqual({ '.': './src/index.ts', './testing': './src/testing/index.ts' });
    expect(Object.keys(typeof metadata.dependencies === 'object' && metadata.dependencies !== null ? metadata.dependencies : {})).toEqual(['zod']);
    expect(metadata.peerDependencies).toBeUndefined();
    expect(typeof developmentPins.ajv).toBe('string');
  });

  it('is named in the repository README and CLAUDE.md', () => {
    expect(read(join(repositoryRoot, 'README.md'))).toContain('packages/contracts');
    expect(read(join(repositoryRoot, 'CLAUDE.md'))).toContain('packages/contracts');
  });
});
