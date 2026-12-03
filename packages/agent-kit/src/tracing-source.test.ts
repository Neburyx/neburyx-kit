import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TRACING_NAME = /\b(LANGSMITH|LANGCHAIN)_/;
const ENVIRONMENT_WRITE = /process\.env(?:\.\w+|\[[^\]]*\])?\s*=(?!=)|delete\s+process\.env|Object\.(?:assign|defineProperty)\(\s*process\.env/;

/** The one file that may name the tracing variables and write to the environment: the guard, at the top of the source folder. */
const GUARD_FILE = 'framework-guard.ts';

function sourceFiles(dir: string, root: string = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, root);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && path !== join(root, GUARD_FILE) ? [path] : [];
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
  const folder = fileURLToPath(new URL('.', import.meta.url));

  it('names no LANGSMITH_ or LANGCHAIN_ variable and writes nothing to the environment, but in the guard file', () => {
    expect(tracingProblems(folder)).toEqual([]);
  });

  it('exempts the guard file alone: it is the one file that names a tracing variable', () => {
    const named = sourceFiles(folder, join(folder, 'elsewhere')).filter((path) => TRACING_NAME.test(readFileSync(path, 'utf8')));
    expect(named.map((path) => path.slice(folder.length))).toEqual([GUARD_FILE]);
  });

  it('finds a copy of the guard under another name or in a subfolder', () => {
    const root = mkdtempSync(join(tmpdir(), 'tracing-source-'));
    try {
      mkdirSync(join(root, 'src', 'nested'), { recursive: true });
      const guard = readFileSync(join(folder, GUARD_FILE), 'utf8');
      writeFileSync(join(root, 'src', 'copy-of-guard.ts'), guard);
      writeFileSync(join(root, 'src', 'nested', GUARD_FILE), guard);
      expect(tracingProblems(join(root, 'src')).filter((problem) => problem.includes('names a tracing variable'))).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
