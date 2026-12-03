import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');
const PRODUCT = ['@neburyx', '/'].join('');
const SDK = ['@modelcontext', 'protocol'].join('');
const PROVIDERS = ['llm-providers', 'openai', '@anthropic-ai', '@langchain/openai'];
const escape = (text: string): string => text.replace(/[/@.-]/g, (character) => `\\${character}`);

const BANNED = [
  { name: 'product import', pattern: new RegExp(`${escape(PRODUCT)}`) },
  { name: 'file system', pattern: /node:fs|from 'fs'/ },
  { name: 'network', pattern: /node:(http|https|http2|net|tls|dgram|dns)\b/ },
  { name: 'process', pattern: /node:(child_process|worker_threads|cluster)\b/ },
  { name: 'environment read', pattern: /process\.env/ },
  { name: 'provider', pattern: new RegExp(PROVIDERS.map(escape).join('|')) },
  { name: 'protocol SDK', pattern: new RegExp(escape(SDK)) },
  { name: 'standard error', pattern: /process\.stderr|console\./ },
];

const productionSources = (): readonly string[] => readdirSync(SRC).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
const violations = (sources: Readonly<Record<string, string>>): string[] =>
  Object.entries(sources).flatMap(([file, text]) => BANNED.filter((rule) => rule.pattern.test(text)).map((rule) => `${file}: ${rule.name}`));
const withoutKitScope = (text: string): string => text.replaceAll('@neburyx-kit/', '');

describe('the example boundary', () => {
  it('refuses each kind of import and read on a disposable source built at run time', () => {
    const samples: Record<string, string> = {
      'product import': `import x from '${PRODUCT}core';`,
      'file system': `import { readFileSync } from 'node:${'fs'}';`,
      network: `import http from 'node:${'http'}';`,
      process: `import { fork } from 'node:${'child_process'}';`,
      'environment read': `const v = process.${'env'}.KEY;`,
      provider: `import x from '${PROVIDERS[1]}';`,
      'protocol SDK': `import x from '${SDK}/sdk/server';`,
      'standard error': `process.${'stderr'}.write('x');`,
    };
    for (const [name, text] of Object.entries(samples)) expect(violations({ sample: text })).toEqual([`sample: ${name}`]);
  });

  it('finds none in the production sources', () => {
    const sources = Object.fromEntries(productionSources().map((file) => [file, readFileSync(join(SRC, file), 'utf8')]));
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(violations(sources)).toEqual([]);
  });

  it('lists no product, provider or protocol SDK package in the manifest or the lockfile importer', () => {
    const manifest = readFileSync(join(ROOT, 'package.json'), 'utf8');
    const lock = readFileSync(join(ROOT, '..', '..', 'pnpm-lock.yaml'), 'utf8');
    const start = lock.indexOf('  examples/mcp-server:');
    expect(start).toBeGreaterThan(-1);
    const importer = lock.slice(start, lock.indexOf('\n\n', start));
    for (const text of [manifest, importer]) {
      expect(withoutKitScope(text)).not.toContain(PRODUCT);
      expect(text).not.toContain(SDK);
      for (const name of PROVIDERS) expect(text).not.toContain(name);
    }
  });

  it('writes to standard output only in the entry file', () => {
    const writers = productionSources().filter((file) => /process\.stdout/.test(readFileSync(join(SRC, file), 'utf8')));
    expect(writers).toEqual(['main.ts']);
  });

  it('reads standard input only in the entry file', () => {
    const readers = productionSources().filter((file) => /process\.stdin/.test(readFileSync(join(SRC, file), 'utf8')));
    expect(readers).toEqual(['main.ts']);
  });
});
