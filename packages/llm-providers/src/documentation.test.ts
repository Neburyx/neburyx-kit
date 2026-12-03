import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as api from './index.ts';
import * as testing from './testing/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const packageFolder = join(here, '..');
const repositoryRoot = join(packageFolder, '..', '..');
const PRIVATE_ID = /\b(EP|FE|DC|DD|DR|DP|OD|B)-?\d/;
const read = (path: string): string => readFileSync(path, 'utf8');

function typeExports(indexPath: string): string[] {
  return [...read(indexPath).matchAll(/export type \{([^}]*)\}/g)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim()).filter((name) => name !== ''));
}

function listedNames(markdown: string, heading: string): string[] {
  const section = (markdown.split(heading)[1] ?? '').split('\n## ')[0] ?? '';
  return [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1] ?? '');
}

describe('the package README', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const cases = [
    { heading: '## API reference', exported: [...Object.keys(api), ...typeExports(join(here, 'index.ts'))].sort() },
    { heading: '## Testing entry reference', exported: [...Object.keys(testing), ...typeExports(join(here, 'testing', 'index.ts'))].sort() },
  ];

  it.each(cases)('lists every value and type export under $heading, once', ({ heading, exported }) => {
    const listed = listedNames(readme, heading);
    expect(exported.filter((name) => !listed.includes(name))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it.each(cases)('names no export that does not exist under $heading', ({ heading, exported }) => {
    expect(listedNames(readme, heading).filter((name) => !exported.includes(name))).toEqual([]);
  });

  it('keeps the test helpers out of the main entry', () => {
    for (const name of Object.keys(testing)) expect(Object.keys(api)).not.toContain(name);
  });

  it('says how a host builds each adapter, gives the credential and the destination, and how a fork runs the conformance cases', () => {
    for (const phrase of ['createAnthropicModel', 'createLocalModel', 'createAnthropicChatModel', 'createOpenAiCompatibleChatModel', 'credential', 'baseUrl', 'CONFORMANCE_CASES', 'ConformanceRig']) expect(readme).toContain(phrase);
  });

  it('holds no private ID, label or feature name', () => {
    expect(readme).not.toMatch(PRIVATE_ID);
  });
});

describe('the repository documents', () => {
  it('name the package in the repository README and CLAUDE.md', () => {
    expect(read(join(repositoryRoot, 'README.md'))).toContain('packages/llm-providers');
    expect(read(join(repositoryRoot, 'CLAUDE.md'))).toContain('packages/llm-providers');
  });
});
