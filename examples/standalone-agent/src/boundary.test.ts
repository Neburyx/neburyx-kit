import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');
const PRODUCT = ['@neburyx', '/'].join('');
const PROVIDERS = ['llm-providers', 'openai', '@anthropic-ai', '@langchain/openai'];
const BANNED = [
  { name: 'product import', pattern: new RegExp(PRODUCT.replace('/', '\\/') + '(?!kit)') },
  { name: 'file system', pattern: /node:fs|from 'fs'/ },
  { name: 'network', pattern: /node:(http|https|net|tls|dgram)\b/ },
  { name: 'process', pattern: /node:(child_process|worker_threads|cluster)\b/ },
  { name: 'environment read', pattern: /process\.env/ },
  { name: 'provider', pattern: new RegExp(PROVIDERS.map((name) => name.replace('/', '\\/')).join('|')) },
];

const productionSources = (): readonly string[] => readdirSync(SRC).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
const violations = (sources: Readonly<Record<string, string>>): string[] =>
  Object.entries(sources).flatMap(([file, text]) => BANNED.filter((rule) => rule.pattern.test(text)).map((rule) => `${file}: ${rule.name}`));

describe('the example boundary', () => {
  it('refuses each kind of import and read in a disposable source', () => {
    const samples: Record<string, string> = {
      'product import': `import x from '${PRODUCT}core';`,
      'file system': `import { readFileSync } from 'node:${'fs'}';`,
      network: `import http from 'node:${'http'}';`,
      process: `import { fork } from 'node:${'child_process'}';`,
      'environment read': `const v = process.${'env'}.KEY;`,
      provider: `import x from '${PROVIDERS[1]}';`,
    };
    for (const [name, text] of Object.entries(samples)) expect(violations({ sample: text })).toEqual([`sample: ${name}`]);
  });

  it('finds none in the production sources', () => {
    const sources = Object.fromEntries(productionSources().map((file) => [file, readFileSync(join(SRC, file), 'utf8')]));
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(violations(sources)).toEqual([]);
  });

  it('lists no product or provider package in the manifest or the lockfile importer', () => {
    const manifest = readFileSync(join(ROOT, 'package.json'), 'utf8');
    expect(manifest.replaceAll('@neburyx-kit/', '')).not.toContain(PRODUCT);
    for (const name of PROVIDERS) expect(manifest).not.toContain(name);
    const lock = readFileSync(join(ROOT, '..', '..', 'pnpm-lock.yaml'), 'utf8');
    const start = lock.indexOf('  examples/standalone-agent:');
    const importer = lock.slice(start, lock.indexOf('\n\n', start));
    expect(start).toBeGreaterThan(-1);
    expect(importer.replaceAll('@neburyx-kit/', '')).not.toContain(PRODUCT);
    for (const name of PROVIDERS) expect(importer).not.toContain(name);
  });

  it('writes to standard output only in the entry file', () => {
    const writers = productionSources().filter((file) => /process\.std(out|err)|console\./.test(readFileSync(join(SRC, file), 'utf8')));
    expect(writers).toEqual(['main.ts']);
  });
});
