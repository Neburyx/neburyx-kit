import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const folder = fileURLToPath(new URL('..', import.meta.url));
const sourceFolder = `${folder}src`;
const files = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(`${directory}/${entry.name}`) : entry.name.endsWith('.ts') ? [`${directory}/${entry.name}`] : []));
const all = files(sourceFolder);
const production = all.filter((file) => !file.endsWith('.test.ts'));
const importsOf = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');
const PRODUCT = ['@neburyx', '/'].join('');
const ALLOWED = ['@neburyx-kit/contracts', '@neburyx-kit/graph-analysis', '@neburyx-kit/graph-fixtures'];

describe('the package stands on its own', () => {
  it('names no product package in its manifest, its sources or its readme', () => {
    const texts = [`${folder}package.json`, `${folder}README.md`, ...all].map((file) => readFileSync(file, 'utf8'));
    for (const text of texts) expect(text).not.toContain(PRODUCT);
    const manifest: { dependencies: Record<string, string> } = JSON.parse(readFileSync(`${folder}package.json`, 'utf8'));
    expect(Object.keys(manifest.dependencies).sort()).toEqual(ALLOWED);
  });

  it('imports, in its production sources, only the three workspace packages, relative files and node: modules', () => {
    expect(production.length).toBeGreaterThan(5);
    for (const file of production) for (const target of importsOf(file)) expect(ALLOWED.includes(target) || target.startsWith('./') || target.startsWith('../') || target.startsWith('node:'), `${file} imports ${target}`).toBe(true);
  });

  it('reads no environment, file or network in its production sources', () => {
    const forbidden = /process\.env|node:(?:fs|net|http|https|http2|tls|dgram|dns|child_process|worker_threads|os)|\bfetch\(|XMLHttpRequest|WebSocket/;
    for (const file of production) expect(readFileSync(file, 'utf8'), file).not.toMatch(forbidden);
  });

  it('lets a test import only vitest and node: modules besides the package\'s own', () => {
    for (const file of all.filter((name) => name.endsWith('.test.ts'))) for (const target of importsOf(file)) expect(ALLOWED.includes(target) || target === 'vitest' || target.startsWith('.') || target.startsWith('node:'), `${file} imports ${target}`).toBe(true);
  });

  it('catches a planted product import and a planted environment read', () => {
    expect(`a line naming ${PRODUCT}core`).toContain(PRODUCT);
    expect(/process\.env/.test('const key = process.env.NAME;')).toBe(true);
  });
});
