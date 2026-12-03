import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const testingFolder = fileURLToPath(new URL('.', import.meta.url));
const FORBIDDEN = ['net', 'http', 'https', 'http2', 'tls', 'dgram', 'dns', 'fs', 'child_process', 'worker_threads', 'process', 'test', 'vitest', 'jest', 'mocha', '@anthropic-ai/sdk', 'openai', '@langchain/anthropic', '@langchain/openai'];
const shippedFiles = readdirSync(testingFolder).filter((name) => name.endsWith('.ts') && !name.includes('.test.'));

function forbiddenImports(text: string): string[] {
  const specifiers = [...text.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? match[2] ?? '');
  return specifiers.filter((specifier) => {
    const base = specifier.replace(/^node:/, '');
    return FORBIDDEN.some((name) => base === name || base.startsWith(`${name}/`));
  });
}

describe('the files of the shipped testing entry', () => {
  it('include the fixture model, so that the scan covers it', () => {
    expect(shippedFiles).toContain('fixture.ts');
  });

  it.each(shippedFiles)('%s imports no network, file, process or client module and no test runner', (file) => {
    expect(forbiddenImports(readFileSync(join(testingFolder, file), 'utf8'))).toEqual([]);
  });

  it('catches a file that imports a network module, a file module or a test runner', () => {
    const bad = "import http from 'node:http';\nimport { it } from 'vitest';\nimport 'node:fs';\nconst x = await import('node:net');\n";
    expect(forbiddenImports(bad)).toEqual(['node:http', 'vitest', 'node:fs', 'node:net']);
  });
});
