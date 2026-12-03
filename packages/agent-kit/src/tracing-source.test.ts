import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TRACING_NAME = /\b(LANGSMITH|LANGCHAIN)_/;
const ENVIRONMENT_WRITE = /process\.env(?:\.\w+|\[[^\]]*\])?\s*=(?!=)|delete\s+process\.env|Object\.(?:assign|defineProperty)\(\s*process\.env/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

/** What in the source of a folder names a tracing variable or writes to the environment. */
function tracingProblems(dir: string): string[] {
  return sourceFiles(dir).flatMap((path) => {
    const text = readFileSync(path, 'utf8');
    return [...(TRACING_NAME.test(text) ? [`${path}: names a tracing variable`] : []), ...(ENVIRONMENT_WRITE.test(text) ? [`${path}: writes to the environment`] : [])];
  });
}

describe('the package source and the tracing variables', () => {
  it('names no LANGSMITH_ or LANGCHAIN_ variable and writes nothing to the environment', () => {
    expect(tracingProblems(fileURLToPath(new URL('.', import.meta.url)))).toEqual([]);
  });

  it.each([
    ['reads a tracing variable', "export const on = process.env['LANGSMITH_TRACING'];\n", 'names a tracing variable'],
    ['names a LangChain variable', "export const name = 'LANGCHAIN_VERBOSE';\n", 'names a tracing variable'],
    ['deletes from the environment', "delete process.env.SOME_NAME;\nexport const x = 1;\n", 'writes to the environment'],
    ['assigns to the environment', "process.env.SOME_NAME = 'on';\nexport const x = 1;\n", 'writes to the environment'],
  ])('finds a planted source that %s', (_name, source, problem) => {
    const root = mkdtempSync(join(tmpdir(), 'tracing-source-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src', 'planted.ts'), source);
      expect(tracingProblems(join(root, 'src')).join('\n')).toContain(problem);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
