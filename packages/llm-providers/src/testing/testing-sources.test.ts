import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const testingFolder = fileURLToPath(new URL('.', import.meta.url));
const FORBIDDEN = ['fs', 'child_process', 'worker_threads', 'process', 'test', 'vitest', 'jest', 'mocha'];
const shippedFiles = readdirSync(testingFolder).filter((name) => name.endsWith('.ts') && !name.includes('.test.'));

function forbiddenImports(text: string): string[] {
  const specifiers = [...text.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? match[2] ?? '');
  return specifiers.filter((specifier) => {
    const base = specifier.replace(/^node:/, '');
    return FORBIDDEN.some((name) => base === name || base.startsWith(`${name}/`));
  });
}

describe('the files of the shipped testing entry', () => {
  it('include the stub server, so that the scan covers it', () => {
    expect(shippedFiles).toContain('stub.ts');
  });

  it.each(shippedFiles)('%s imports no file, process or test-runner module', (file) => {
    expect(forbiddenImports(readFileSync(join(testingFolder, file), 'utf8'))).toEqual([]);
  });

  it('allows the HTTP module and catches a file module, a process module and a test runner', () => {
    expect(forbiddenImports("import { createServer } from 'node:http';\n")).toEqual([]);
    const bad = "import { it } from 'vitest';\nimport 'node:fs';\nconst x = await import('node:child_process');\n";
    expect(forbiddenImports(bad)).toEqual(['vitest', 'node:fs', 'node:child_process']);
  });
});
