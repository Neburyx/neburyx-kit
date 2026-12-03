import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcFolder = fileURLToPath(new URL('.', import.meta.url));
const META_TESTS = new Set(['package-boundary.test.ts', 'manifest.test.ts', 'documentation.test.ts', 'sources.test.ts', 'testing/testing-sources.test.ts']);
const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : entry.name.endsWith('.ts') ? [join(folder, entry.name)] : []));
const sources = files(srcFolder).map((path) => ({ name: path.slice(srcFolder.length), text: readFileSync(path, 'utf8') }));

const ENVIRONMENT_READ = new RegExp(['process', 'env'].join('\\.'));
const VENDOR_HOSTS = [['api', 'anthropic', 'com'].join('.'), ['api', 'openai', 'com'].join('.')];
const KEY_SHAPE = new RegExp(['sk', '[A-Za-z0-9_-]{16,}'].join('-'));
const FILE_IMPORT = /(?:from|import\()\s*['"](?:node:)?fs(?:\/[^'"]*)?['"]|(?:^|\n)\s*import\s+['"](?:node:)?fs(?:\/[^'"]*)?['"]/;

const problemsOf = (text: string): string[] => [
  ...(ENVIRONMENT_READ.test(text) ? ['reads the process environment'] : []),
  ...VENDOR_HOSTS.filter((host) => text.includes(host)).map((host) => `names the live host ${host}`),
  ...(KEY_SHAPE.test(text) ? ['holds a key-shaped literal'] : []),
];

describe('the sources of the package and its tests', () => {
  it('cover the adapters and their tests, so that the scan sees them', () => {
    expect(sources.map((source) => source.name)).toEqual(expect.arrayContaining(['anthropic.ts', 'local.ts', 'anthropic.test.ts', 'testing/stub.ts']));
  });

  it.each(sources.map((source) => [source.name, source.text] as const))('%s reads no environment variable, names no live provider host and holds no key-shaped literal', (_name, text) => {
    expect(problemsOf(text)).toEqual([]);
  });

  it.each(sources.filter((source) => !META_TESTS.has(source.name)).map((source) => [source.name, source.text] as const))('%s imports no file module', (_name, text) => {
    expect(FILE_IMPORT.test(text)).toBe(false);
  });

  it('catches an environment read, a live host, a key-shaped literal and a file import', () => {
    const bad = `import { readFileSync } from 'node:fs';\nconst a = ${['process', 'env'].join('.')}.X;\nconst b = 'https://${VENDOR_HOSTS[0]}';\nconst c = '${['sk', 'abcdefghijklmnopqrstuvwx'].join('-')}';\n`;
    expect(problemsOf(bad)).toEqual(['reads the process environment', `names the live host ${VENDOR_HOSTS[0]}`, 'holds a key-shaped literal']);
    expect(FILE_IMPORT.test(bad)).toBe(true);
  });
});
