import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkRepoStructure } from './structure.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const created: string[] = [];

afterEach(() => {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function repoWith(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'kit-structure-'));
  created.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

describe('the repo structure check', () => {
  it('accepts a repo without packages', () => {
    expect(checkRepoStructure(repoWith({ 'README.md': 'x' }))).toEqual([]);
  });

  it('refuses a package without a boundary test', () => {
    const violations = checkRepoStructure(repoWith({ 'packages/alpha/package.json': '{}' }));
    expect(violations.map((entry) => entry.message)).toEqual(['has no src/package-boundary.test.ts']);
  });

  it('refuses a boundary test that does not call the check', () => {
    const violations = checkRepoStructure(repoWith({ 'packages/alpha/src/package-boundary.test.ts': "import { it } from 'vitest';\nit('x', () => {});" }));
    expect(violations.map((entry) => entry.message)).toEqual(['does not call assertPackageBoundary']);
  });

  it('accepts a boundary test that calls the check', () => {
    const text = "import { fileURLToPath } from 'node:url';\nimport { assertPackageBoundary } from '@neburyx-kit/package-boundary';\nimport { it } from 'vitest';\nit('x', () => {\n  assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'core' });\n});";
    expect(checkRepoStructure(repoWith({ 'packages/alpha/src/package-boundary.test.ts': text }))).toEqual([]);
  });

  it('accepts the check imported under another name', () => {
    const text = "import { resolve } from 'node:path';\nimport { assertPackageBoundary as verify } from '@neburyx-kit/package-boundary';\nimport { test } from 'vitest';\ntest('x', () => verify({ packageDir: resolve(import.meta.dirname, '..'), kind: 'provider' }));";
    expect(checkRepoStructure(repoWith({ 'packages/alpha/src/package-boundary.test.ts': text }))).toEqual([]);
  });

  it('refuses a locally defined function of the same name that the shared check does not provide', () => {
    const text = "const assertPackageBoundary = (_: unknown): void => undefined;\nassertPackageBoundary({});";
    expect(checkRepoStructure(repoWith({ 'packages/alpha/src/package-boundary.test.ts': text })).map((entry) => entry.message)).toEqual(['does not call assertPackageBoundary']);
  });
});

describe('the repo structure check and comments', () => {
  it('refuses a boundary test that only mentions the check in a comment or a string', () => {
    const text = "// assertPackageBoundary({ packageDir: '.', kind: 'core' });\nconst note = 'assertPackageBoundary(x)';\n";
    expect(checkRepoStructure(repoWith({ 'packages/alpha/src/package-boundary.test.ts': text })).map((entry) => entry.message)).toEqual(['does not call assertPackageBoundary']);
  });
});

describe('the repo structure check and the shape of the call', () => {
  const header = "import { fileURLToPath } from 'node:url';\nimport { assertPackageBoundary } from '@neburyx-kit/package-boundary';\nimport { it } from 'vitest';\n";
  const folder = "fileURLToPath(new URL('..', import.meta.url))";
  const refused = (text: string): string[] => checkRepoStructure(repoWith({ 'packages/alpha/src/package-boundary.test.ts': text })).map((entry) => entry.message);
  const notCalled = ['does not call assertPackageBoundary'];

  it('refuses a call that a local binding shadows although the shared import exists', () => {
    expect(refused(`${header}it('x', () => {\n  const assertPackageBoundary = (_: unknown): void => undefined;\n  assertPackageBoundary({ packageDir: ${folder}, kind: 'core' });\n});`)).toEqual(notCalled);
  });

  it('refuses a call outside a test', () => {
    expect(refused(`${header}assertPackageBoundary({ packageDir: ${folder}, kind: 'core' });`)).toEqual(notCalled);
  });

  it('refuses a call without the folder or without the kind', () => {
    expect(refused(`${header}it('x', () => assertPackageBoundary({ kind: 'core' }));`)).toEqual(notCalled);
    expect(refused(`${header}it('x', () => assertPackageBoundary({ packageDir: ${folder} }));`)).toEqual(notCalled);
  });

  it('refuses a folder that is not the package of the test and a kind that is not allowed', () => {
    expect(refused(`${header}it('x', () => assertPackageBoundary({ packageDir: fileURLToPath(new URL('../other', import.meta.url)), kind: 'core' }));`)).toEqual(notCalled);
    expect(refused(`${header}it('x', () => assertPackageBoundary({ packageDir: '/somewhere/else', kind: 'core' }));`)).toEqual(notCalled);
    expect(refused(`${header}it('x', () => assertPackageBoundary({ packageDir: ${folder}, kind: 'other' }));`)).toEqual(notCalled);
  });

  it('refuses a test function that is defined locally instead of imported from the test runner', () => {
    const text = `import { fileURLToPath } from 'node:url';\nimport { assertPackageBoundary } from '@neburyx-kit/package-boundary';\nconst it = (_: string, run: () => void): void => run();\nit('x', () => assertPackageBoundary({ packageDir: ${folder}, kind: 'core' }));`;
    expect(refused(text)).toEqual(notCalled);
  });
});
