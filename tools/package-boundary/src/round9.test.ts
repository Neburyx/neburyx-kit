import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPackageBoundary } from './check.ts';
import { createContainedHost } from './contained-host.ts';
import { readSourceFacts } from './imports.ts';
import { isInside } from './paths.ts';
import { checkRepoStructure } from './structure.ts';
import { createTemporaryRepo, removeTemporaryRepos, type PackageSpec } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(() => {
  removeTemporaryRepos();
  vi.restoreAllMocks();
});

const BUILD_EXCLUDE = ['src/testing/**', 'src/**/*.test.ts', 'src/**/*.spec.ts'];

function run(spec: PackageSpec, config?: unknown, kind: 'core' | 'provider' = 'core'): { found: string; root: string; packageDir: string } {
  const repo = createTemporaryRepo(spec);
  if (config !== undefined) writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify(config));
  const found = checkPackageBoundary({ packageDir: repo.packageDir, kind, repoRoot: repo.root }).map((violation) => `${violation.file} ${violation.message}`).join('\n');
  return { found, root: repo.root, packageDir: repo.packageDir };
}

function outsideFolder(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'kit-outside-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

function write(root: string, path: string, content: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
}

describe('project references', () => {
  it('inspects a referenced project, including a nested one, for test support', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const a = 1;' } });
    write(repo.root, 'packages/other/src/testing/helper.ts', 'export const h = 1;');
    write(repo.root, 'packages/other/tsconfig.json', JSON.stringify({ files: ['src/testing/helper.ts'] }));
    write(repo.root, 'packages/middle/tsconfig.json', JSON.stringify({ references: [{ path: '../other' }] }));
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ include: ['src/index.ts'], references: [{ path: '../middle' }] }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message).join('\n');
    expect(found).toContain('the build includes the test support file packages/other/src/testing/helper.ts');
  });

  it('refuses a reference to a project outside the repo, and one that cannot be read', () => {
    const outside = outsideFolder({ 'tsconfig.json': '{}' });
    const { found } = run({ files: { 'src/index.ts': 'export const a = 1;' } }, { include: ['src/index.ts'], references: [{ path: join(outside, 'tsconfig.json') }, { path: './missing' }] });
    expect(found).toContain('the build references a project outside the repo');
    expect(found).toContain('the referenced project configuration cannot be read');
  });
});

describe('type roots and declaration inputs', () => {
  it('refuses a type root outside the repo', () => {
    const outside = outsideFolder({ 'types/foo/index.d.ts': 'export {};' });
    const { found } = run({ files: { 'src/index.ts': 'export const a = 1;' } }, { compilerOptions: { typeRoots: [join(outside, 'types')] }, include: ['src/index.ts'], exclude: BUILD_EXCLUDE });
    expect(found).toContain('the build configuration names a target outside the repo');
  });

  it('permits a type package inside the repo', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const a = 1;', 'types/foo/index.d.ts': 'export declare const foo: number;' } });
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { typeRoots: ['./types'], types: ['foo'] }, include: ['src/index.ts'], exclude: BUILD_EXCLUDE }));
    expect(checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root })).toEqual([]);
  });

  it('applies the product-import rule to a declaration file and to build inputs outside src', () => {
    expect(run({ files: { 'src/index.ts': 'export const a = 1;', 'src/types.d.ts': "import type { X } from '@neburyx/contracts';\nexport type Y = X;" } }).found).toContain('imports the product package @neburyx/contracts');
    const { found } = run({ files: { 'src/index.ts': 'export const a = 1;', 'extra/more.ts': "import { x } from '@neburyx/contracts';\nexport { x };" } }, { include: ['src/index.ts', 'extra/more.ts'], exclude: BUILD_EXCLUDE });
    expect(found).toContain('imports the product package @neburyx/contracts');
  });
});

describe('concrete resolution targets', () => {
  it('records a wildcard match that goes through an in-repo link to an outside folder, without reading it', () => {
    const outside = outsideFolder({ 'foo.ts': 'export const foo = 1;' });
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { foo } from '@x/foo';" } });
    symlinkSync(outside, join(repo.packageDir, 'linked'));
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@x/*': ['./linked/*'] } }, include: ['src/index.ts'], exclude: BUILD_EXCLUDE }));
    const reads = vi.spyOn(ts.sys, 'readFile');
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message).join('\n');
    const readPaths = reads.mock.calls.map((call) => String(call[0]));
    expect(found).toContain('the build reaches a file outside the repo');
    expect(readPaths.some((path) => path.endsWith('foo.ts') && !path.startsWith(repo.root))).toBe(false);
  });

  it('records a dependency link under node_modules that leads outside the repo', () => {
    const outside = outsideFolder({ 'index.ts': 'export const dep = 1;' });
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { dep } from 'dep/index.ts';" } });
    mkdirSync(join(repo.packageDir, 'node_modules'), { recursive: true });
    symlinkSync(outside, join(repo.packageDir, 'node_modules', 'dep'));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message).join('\n');
    expect(found).toContain('outside the repo');
  });

  it('refuses a linked dependency and an import mapping that point outside the repo', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const a = 1;' }, dependencies: { helper: 'file:../../../elsewhere', other: 'link:../sibling' } });
    writeFileSync(join(repo.packageDir, 'package.json'), JSON.stringify({ name: '@neburyx-kit/sample', dependencies: { helper: 'file:../../../elsewhere', other: 'link:../sibling' }, imports: { '#x': './../../../elsewhere/x.ts' } }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found).toContain('package.json names a local target outside the repo: ../../../elsewhere');
    expect(found).toContain('package.json names a local target outside the repo: ./../../../elsewhere/x.ts');
    expect(found.some((message) => message.includes('../sibling'))).toBe(false);
  });

  it('refuses an outside build info file and rootDirs entry', () => {
    const outside = outsideFolder({});
    const { found } = run({ files: { 'src/index.ts': 'export const a = 1;' } }, { compilerOptions: { incremental: true, tsBuildInfoFile: join(outside, 'x.tsbuildinfo'), rootDirs: ['./src', outside] }, include: ['src/index.ts'], exclude: BUILD_EXCLUDE });
    expect(found.match(/names a target outside the repo/g)?.length).toBe(2);
  });
});

describe('test support classified by its physical target', () => {
  it('refuses a link that hides a testing folder, and a workspace link kept under node_modules', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const a = 1;', 'src/testing/h.ts': 'export const h = 1;' } });
    symlinkSync(join(repo.packageDir, 'src', 'testing'), join(repo.packageDir, 'helpers'));
    write(repo.root, 'packages/other/src/testing/g.ts', 'export const g = 1;');
    mkdirSync(join(repo.packageDir, 'node_modules'), { recursive: true });
    symlinkSync(join(repo.root, 'packages', 'other'), join(repo.packageDir, 'node_modules', 'dep'));
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ files: ['src/index.ts', 'helpers/h.ts', 'node_modules/dep/src/testing/g.ts'] }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message).join('\n');
    expect(found).toContain('the build includes the test support file helpers/h.ts');
    expect(found).toContain('node_modules/dep/src/testing/g.ts');
  });
});

describe('library I/O forms', () => {
  const messagesOf = (text: string, kind: 'core' | 'provider' = 'core'): string => run({ files: { 'src/index.ts': text } }, undefined, kind).found;

  it('refuses a CommonJS process binding, a destructured environment, and destructured network globals', () => {
    expect(messagesOf("const p = require('node:process');\nexport const k = p.env.SERVICE_TOKEN;")).toMatch(/process\.env/);
    expect(messagesOf("const { env } = process;\nexport const k = env;")).toMatch(/process\.env/);
    expect(messagesOf("const { env: e } = require('process');\nexport const k = e;")).toMatch(/process\.env/);
    expect(messagesOf("import proc = require('node:process');\nexport const k = proc.env['HOME'];", 'provider')).toMatch(/process\.env/);
    expect(messagesOf('const { fetch } = globalThis;\nexport const f = fetch;')).toMatch(/uses the global fetch/);
    expect(messagesOf("const { WebSocket: Socket } = globalThis;\nexport const s = Socket;")).toMatch(/uses the global WebSocket/);
    expect(messagesOf('export const f = self.fetch;')).toMatch(/uses the global fetch/);
  });

  it('refuses a core import of the transport provider and of the built-in database module', () => {
    expect(messagesOf("export * from '@neburyx-kit/llm-providers';")).toMatch(/transport provider/);
    expect(messagesOf("import { DatabaseSync } from 'node:sqlite';\nexport { DatabaseSync };")).toMatch(/a core package imports node:sqlite/);
    expect(messagesOf("import { DatabaseSync } from 'node:sqlite';\nexport { DatabaseSync };", 'provider')).toMatch(/a provider package imports node:sqlite/);
  });

  it('passes host-supplied ports and locally bound names', () => {
    expect(messagesOf('export const run = (fetch: (url: string) => unknown) => fetch("x");')).toBe('');
    expect(messagesOf('const process = { env: { A: 1 } };\nconst { env } = process;\nexport const e = env;')).toBe('');
    expect(messagesOf('const globalThis = { fetch: 1 };\nconst { fetch } = globalThis;\nexport const f = fetch;')).toBe('');
    expect(messagesOf("import sqlite from 'sqlite';\nexport { sqlite };")).toBe('');
  });
});

describe('analysis hosts read nothing from disk', () => {
  it('does not touch the filesystem when analysing a source or a boundary test', () => {
    const spies = (['readFile', 'fileExists', 'directoryExists', 'getDirectories', 'readDirectory'] as const).map((name) => vi.spyOn(ts.sys, name));
    readSourceFacts('x.ts', "import a from './a';\nimport b from 'pkg';\nexport const k = process.env.HOME;");
    const root = mkdtempSync(join(tmpdir(), 'kit-structure-'));
    write(root, 'packages/alpha/src/package-boundary.test.ts', "import { it } from 'vitest';\nimport { assertPackageBoundary } from '@neburyx-kit/package-boundary';\nit('x', () => assertPackageBoundary({ packageDir: '', kind: 'core' }));");
    const before = spies.map((spy) => spy.mock.calls.length);
    checkRepoStructure(root);
    readSourceFacts('y.ts', "import c from './c';");
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual(before);
    expect(spies[0]?.mock.calls.length).toBe(0);
  });
});

describe('the repo structure check and containment', () => {
  it('refuses a linked packages folder, a linked package entry and a linked boundary test', () => {
    const outside = outsideFolder({ 'alpha/src/package-boundary.test.ts': 'export {};' });
    const linkedFolder = mkdtempSync(join(tmpdir(), 'kit-structure-'));
    symlinkSync(outside, join(linkedFolder, 'packages'));
    expect(checkRepoStructure(linkedFolder).map((entry) => entry.message).join('\n')).toContain('packages folder is a symbolic link');

    const entry = mkdtempSync(join(tmpdir(), 'kit-structure-'));
    mkdirSync(join(entry, 'packages'));
    symlinkSync(join(outside, 'alpha'), join(entry, 'packages', 'alpha'));
    expect(checkRepoStructure(entry).map((violation) => violation.message).join('\n')).toContain('package entry is a symbolic link');

    const test = mkdtempSync(join(tmpdir(), 'kit-structure-'));
    mkdirSync(join(test, 'packages/alpha/src'), { recursive: true });
    symlinkSync(join(outside, 'alpha/src/package-boundary.test.ts'), join(test, 'packages/alpha/src/package-boundary.test.ts'));
    expect(checkRepoStructure(test).map((violation) => violation.message).join('\n')).toContain('boundary test is a symbolic link');
  });

  const boundaryTest = (body: string): string => `import { fileURLToPath } from 'node:url';\nimport { assertPackageBoundary } from '@neburyx-kit/package-boundary';\nimport { describe, it } from 'vitest';\n${body}`;
  const call = "assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'core' });";
  const verdict = (text: string): string[] => {
    const root = mkdtempSync(join(tmpdir(), 'kit-structure-'));
    write(root, 'packages/alpha/src/package-boundary.test.ts', text);
    return checkRepoStructure(root).map((violation) => violation.message);
  };

  it('refuses a checkout root override, a skipped suite, and a conditional or short-circuited call', () => {
    expect(verdict(boundaryTest(`it('x', () => { assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'core', repoRoot: '/' }); });`))).toEqual(['does not call assertPackageBoundary']);
    expect(verdict(boundaryTest(`describe.skip('s', () => { it('x', () => { ${call} }); });`))).toEqual(['does not call assertPackageBoundary']);
    expect(verdict(boundaryTest(`describe.skipIf(true)('s', () => { it('x', () => { ${call} }); });`))).toEqual(['does not call assertPackageBoundary']);
    expect(verdict(boundaryTest(`it('x', () => { if (process.env.CI) { ${call} } });`))).toEqual(['does not call assertPackageBoundary']);
    expect(verdict(boundaryTest(`it('x', () => { return; ${call} });`))).toEqual(['does not call assertPackageBoundary']);
    expect(verdict(boundaryTest(`it('x', () => { false && ${call} });`))).toEqual(['does not call assertPackageBoundary']);
  });

  it('accepts the plain call, also inside a describe', () => {
    expect(verdict(boundaryTest(`it('x', () => { ${call} });`))).toEqual([]);
    expect(verdict(boundaryTest(`describe('s', () => { it('x', () => { ${call} }); });`))).toEqual([]);
  });

  it('keeps a name that begins with two dots inside, and an unrelated folder outside', () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-paths-'));
    mkdirSync(join(root, '..dots'), { recursive: true });
    expect(isInside(root, join(root, '..dots', 'file.ts'))).toBe(true);
    expect(isInside(root, join(root, '..', 'elsewhere', 'file.ts'))).toBe(false);
  });

  it('lists nothing through a linked directory, resolves no outside real path, and records both', () => {
    const outside = outsideFolder({ 'sub/a.ts': 'export {};' });
    const root = mkdtempSync(join(tmpdir(), 'kit-host-'));
    symlinkSync(outside, join(root, 'linked'));
    mkdirSync(join(root, 'real'));
    const contained = createContainedHost(root);
    const compiler = contained.createCompilerHost({});
    expect(compiler.getDirectories?.(root)).toEqual(['real']);
    expect(compiler.getDirectories?.(outside)).toEqual([]);
    expect(compiler.readDirectory?.(outside, ['.ts'], [], ['**/*'])).toEqual([]);
    expect(compiler.realpath?.(join(root, 'linked'))).toBe(join(root, 'linked'));
    expect(contained.blocked).toEqual(expect.arrayContaining([outside, join(root, 'linked')]));
  });
});
