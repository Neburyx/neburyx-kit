import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as api from './index.ts';
import * as testing from './testing/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const packageFolder = join(here, '..');
const repositoryRoot = join(packageFolder, '..', '..');
const PRIVATE_ID = /\b(EP|FE|DC|DD|DR|DA|OD|B)-?\d/;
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

  it('holds no private ID, label or feature name', () => {
    expect(readme).not.toMatch(PRIVATE_ID);
  });

  it('finds an export with no entry and an entry with no export', () => {
    const planted = '## API reference\n\n| Export | What |\n|---|---|\n| `runAgent` | x |\n| `notThere` | y |\n';
    expect(listedNames(planted, '## API reference')).toEqual(['runAgent', 'notThere']);
    expect(Object.keys(api).filter((name) => !listedNames(planted, '## API reference').includes(name)).length).toBeGreaterThan(0);
  });
});

describe('the package metadata and the repository documents', () => {
  const metadata: Record<string, unknown> = JSON.parse(read(join(packageFolder, 'package.json')));

  it('is Apache-2.0, a module, exports its two entry points only and carries the exact dependency list', () => {
    expect(metadata['license']).toBe('Apache-2.0');
    expect(metadata['type']).toBe('module');
    expect(metadata['exports']).toEqual({ '.': './src/index.ts', './testing': './src/testing/index.ts' });
    expect(Object.keys(metadata['dependencies'] as object).sort()).toEqual(['@langchain/core', '@neburyx-kit/contracts', '@neburyx-kit/graph-analysis', '@neburyx-kit/llm-runtime', '@neburyx-kit/screening', 'deepagents', 'langchain', 'zod']);
  });

  it('pins the framework core at the version the model runtime pins, so the tree resolves one', () => {
    const runtime: { dependencies: Record<string, string> } = JSON.parse(read(join(packageFolder, '..', 'llm-runtime', 'package.json')));
    expect((metadata['dependencies'] as Record<string, string>)['@langchain/core']).toBe(runtime.dependencies['@langchain/core']);
  });

  it('is named in the repository README and CLAUDE.md', () => {
    expect(read(join(repositoryRoot, 'README.md'))).toContain('packages/agent-kit');
    expect(read(join(repositoryRoot, 'CLAUDE.md'))).toContain('packages/agent-kit');
  });
});
