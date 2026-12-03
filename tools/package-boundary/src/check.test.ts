import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPackageBoundary } from './check.ts';
import { createTemporaryRepo, removeTemporaryRepos, type PackageSpec } from './test-support.ts';
import type { PackageKind } from './rules.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeTemporaryRepos);

function messages(spec: PackageSpec, kind: PackageKind = 'core', folderName = 'sample'): string[] {
  const repo = createTemporaryRepo(spec, folderName);
  return checkPackageBoundary({ packageDir: repo.packageDir, kind, repoRoot: repo.root }).map((violation) => `${violation.file} ${violation.message}`);
}

const source = (text: string): PackageSpec => ({ files: { 'src/index.ts': text } });

describe('product imports', () => {
  const forms: Record<string, string> = {
    'a static import': "import { x } from '@neburyx/contracts';\nexport const y = x;",
    'a re-export': "export * from '@neburyx/contracts';",
    'a dynamic import': "export const load = () => import('@neburyx/contracts');",
    'a require call': "const m = require('@neburyx/contracts');\nexport default m;",
    'a type-only import': "import type { X } from '@neburyx/contracts';\nexport type Y = X;",
    'an import-equals require': "import legacy = require('@neburyx/contracts');\nexport { legacy };",
    'an import type expression': "export type Z = import('@neburyx/contracts').X;",
  };
  for (const [label, text] of Object.entries(forms)) {
    it(`refuses ${label}, naming the file and the import`, () => {
      expect(messages(source(text)).join('\n')).toMatch(/src\/index\.ts:\d+ imports the product package @neburyx\/contracts/);
    });
  }

  it('refuses a relative import that resolves outside the repo', () => {
    expect(messages(source("export * from '../../../../neburyx/packages/contracts/src/index.ts';")).join('\n')).toMatch(/resolves outside the repo/);
  });

  it('refuses a module reference that is not a string literal', () => {
    expect(messages(source('export const load = (name: string) => import(name);')).join('\n')).toMatch(/not a string literal/);
  });
});

describe('core packages', () => {
  const modules = ['net', 'http', 'https', 'http2', 'tls', 'dgram', 'dns', 'fs', 'child_process', 'dns/promises', 'fs/promises', 'node:net', 'node:fs/promises'];
  for (const name of modules) {
    it(`refuse an import of ${name}`, () => {
      expect(messages(source(`import * as io from '${name}';\nexport { io };`)).join('\n')).toContain(`a core package imports ${name}`);
    });
  }

  for (const name of ['@anthropic-ai/sdk', 'openai', '@langchain/anthropic', '@langchain/openai']) {
    it(`refuse the client module ${name}`, () => {
      expect(messages(source(`import client from '${name}';\nexport { client };`)).join('\n')).toContain(`a core package imports ${name}`);
    });
  }

  for (const name of ['XMLHttpRequest', 'WebSocket']) {
    it(`refuse the global ${name}`, () => {
      expect(messages(source(`export const use = () => new ${name}();`)).join('\n')).toContain(`the global ${name}`);
    });
  }

  it('refuse a global reached through globalThis', () => {
    expect(messages(source("export const go = () => globalThis.fetch('x');")).join('\n')).toContain('the global fetch');
  });

  it('refuse a direct fetch call', () => {
    expect(messages(source("export const go = () => fetch('x');")).join('\n')).toContain('the global fetch');
  });

  it('refuse a credential read from the environment and a computed read', () => {
    expect(messages(source('export const key = process.env.SERVICE_API_KEY;')).join('\n')).toMatch(/computed key or a credential name/);
    expect(messages(source('export const read = (name: string) => process.env[name];')).join('\n')).toMatch(/computed key or a credential name/);
    expect(messages(source('export const all = process.env;')).join('\n')).toMatch(/computed key or a credential name/);
  });

  it('allow worker_threads, path, a plain environment write and local imports', () => {
    const spec: PackageSpec = {
      files: {
        'src/index.ts': "import { Worker } from 'node:worker_threads';\nimport { join } from 'node:path';\nimport { helper } from './helper.ts';\nprocess.env.TRACING_SWITCH = 'false';\nexport { Worker, join, helper };",
        'src/helper.ts': 'export const helper = 1;',
      },
    };
    expect(messages(spec)).toEqual([]);
  });

  it('accept a package of allowed imports only', () => {
    expect(messages(source('export const value = 1;'))).toEqual([]);
  });
});

describe('provider packages', () => {
  const provider: Pick<PackageSpec, 'name'> = { name: '@neburyx-kit/llm-providers' };

  it('may use network modules and client modules', () => {
    const spec: PackageSpec = { ...provider, files: { 'src/index.ts': "import https from 'node:https';\nimport client from '@anthropic-ai/sdk';\nexport { https, client };" } };
    expect(messages(spec, 'provider', 'llm-providers')).toEqual([]);
  });

  it('may not read files, run processes or read the environment', () => {
    for (const text of ["import fs from 'fs';\nexport { fs };", "import cp from 'node:child_process';\nexport { cp };", 'export const home = process.env.HOME;']) {
      expect(messages({ ...provider, files: { 'src/index.ts': text } }, 'provider', 'llm-providers')).not.toEqual([]);
    }
  });

  it('is refused for any other package name', () => {
    expect(messages(source('export const value = 1;'), 'provider').join('\n')).toContain('only @neburyx-kit/llm-providers may be declared a provider package');
  });
});

describe('test support', () => {
  const guarded: [string, Record<string, string>][] = [
    ['a testing folder', { 'src/index.ts': "import { fixture } from './testing/fixture.ts';\nexport { fixture };", 'src/testing/fixture.ts': 'export const fixture = 1;' }],
    ['a test file', { 'src/index.ts': "import { spy } from './spy.test.ts';\nexport { spy };", 'src/spy.test.ts': 'export const spy = 1;' }],
    ['a spec file', { 'src/index.ts': "import { spy } from './spy.spec.ts';\nexport { spy };", 'src/spy.spec.ts': 'export const spy = 1;' }],
  ];
  for (const [label, files] of guarded) {
    it(`refuses production code that imports ${label}`, () => {
      expect(messages({ files }).join('\n')).toContain('production code imports test support');
    });
  }

  it('does not scan the test support itself', () => {
    expect(messages({ files: { 'src/index.ts': 'export const value = 1;', 'src/testing/io.ts': "import fs from 'node:fs';\nexport { fs };" } })).toEqual([]);
  });

  it('refuses a build configuration that leaves a test support file in the build', () => {
    const files = { 'src/index.ts': 'export const value = 1;', 'src/package-boundary.test.ts': 'export {};' };
    expect(messages({ buildExclude: [], files }).join('\n')).toContain('the build includes the test support file src/package-boundary.test.ts');
  });

  it('refuses a spec file of any extension that the build includes', () => {
    const files = { 'src/index.ts': 'export const value = 1;', 'src/helper.spec.mts': 'export {};' };
    expect(messages({ files }).join('\n')).toContain('the build includes the test support file src/helper.spec.mts');
  });

  it('refuses a spec file that the build lists explicitly even when an exclude pattern matches it', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const value = 1;', 'src/helper.spec.ts': 'export {};' } });
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ files: ['src/index.ts', 'src/helper.spec.ts'], exclude: ['src/**/*.spec.ts'] }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found.join('\n')).toContain('the build includes the test support file src/helper.spec.ts');
  });

  it('accepts a build configuration that excludes every test support file', () => {
    const files = { 'src/index.ts': 'export const value = 1;', 'src/a.test.ts': 'export {};', 'src/b.spec.mts': 'export {};', 'src/testing/c.ts': 'export {};' };
    expect(messages({ buildExclude: ['src/testing/**', 'src/**/*.test.ts', 'src/**/*.spec.mts'], files })).toEqual([]);
  });
});

describe('package metadata', () => {
  it('refuses a name outside the scope', () => {
    expect(messages({ name: '@other/sample', files: { 'src/index.ts': '' } }).join('\n')).toContain('does not start with @neburyx-kit/');
  });

  it('refuses a product dependency', () => {
    expect(messages({ dependencies: { '@neburyx/contracts': '1.0.0' }, files: { 'src/index.ts': '' } }).join('\n')).toContain('lists the product package @neburyx/contracts');
  });
});

describe('further boundary cases', () => {
  it('refuses a product dependency declared under an alias', () => {
    expect(messages({ dependencies: { local: 'npm:@neburyx/contracts@1.0.0' }, files: { 'src/index.ts': '' } }).join('\n')).toContain('(as npm:@neburyx/contracts@1.0.0)');
  });

  it('scans module and jsx sources, not only ts files', () => {
    const files = { 'src/index.mjs': "import net from 'node:net';\nexport { net };", 'src/view.tsx': "import fs from 'node:fs';\nexport { fs };" };
    const found = messages({ files }).join('\n');
    expect(found).toContain('src/index.mjs');
    expect(found).toContain('src/view.tsx');
  });

  it('refuses a global reached by bracket access', () => {
    expect(messages(source("export const go = () => globalThis['fetch']('x');")).join('\n')).toContain('the global fetch');
  });

  it('refuses an environment read through a process import', () => {
    expect(messages(source("import { env } from 'node:process';\nexport const key = env.SERVICE_API_KEY;")).join('\n')).toMatch(/computed key or a credential name/);
    expect(messages(source("import proc from 'node:process';\nexport const key = proc.env.SERVICE_TOKEN;")).join('\n')).toMatch(/computed key or a credential name/);
  });

  it('does not report a locally bound name that looks like a network global', () => {
    expect(messages(source("const fetch = (value: number): number => value + 1;\nexport const result = fetch(1);"))).toEqual([]);
  });

  it('refuses a relative import that leaves the repo through a symbolic link', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export * from './link/outside.ts';" } });
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    writeFileSync(join(outside, 'outside.ts'), 'export const value = 1;');
    symlinkSync(outside, join(repo.packageDir, 'src', 'link'));
    expect(checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message).join('\n')).toContain('resolves outside the repo');
  });

  it('still reports a global used outside the scope of a local binding of the same name', () => {
    const text = "export const local = (fetch: (value: string) => string): string => fetch('a');\nexport const global = (): Promise<unknown> => fetch('b');";
    const found = messages(source(text));
    expect(found.filter((entry) => entry.includes('the global fetch'))).toHaveLength(1);
    expect(found.join('\n')).toContain('src/index.ts:2');
  });

  it('refuses an environment read through bracket access to env', () => {
    expect(messages(source("export const key = process['env'].SERVICE_TOKEN;")).join('\n')).toMatch(/computed key or a credential name/);
  });

  it('refuses an absolute path and a file URL that resolve outside the repo', () => {
    expect(messages(source("export * from '/tmp/elsewhere/module.ts';")).join('\n')).toContain('resolves outside the repo');
    expect(messages(source("export * from 'file:///tmp/elsewhere/module.ts';")).join('\n')).toContain('resolves outside the repo');
  });

  it('refuses a source file that is a symbolic link leaving the repo, without reading it', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const value = 1;' } });
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    writeFileSync(join(outside, 'leak.ts'), "import net from 'node:net';\nexport { net };");
    symlinkSync(join(outside, 'leak.ts'), join(repo.packageDir, 'src', 'leak.ts'));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found).toContain('the source file is a symbolic link that resolves outside the repo');
    expect(found.join('\n')).not.toContain('node:net');
  });

  it('refuses a source folder that is a symbolic link leaving the repo, without walking it', () => {
    const repo = createTemporaryRepo({ files: {} });
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    writeFileSync(join(outside, 'index.ts'), "import net from 'node:net';\nexport { net };");
    symlinkSync(outside, join(repo.packageDir, 'src'));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found.join('\n')).toContain('symbolic link that resolves outside the repo');
    expect(found.join('\n')).not.toContain('node:net');
  });

  it('does not report a local object named process, and reports an imported process used before its import', () => {
    expect(messages(source("const process = { env: { SERVICE_TOKEN: 'x' } };\nexport const token = process.env.SERVICE_TOKEN;"))).toEqual([]);
    expect(messages(source("export const token = proc.env.SERVICE_TOKEN;\nimport proc from 'node:process';")).join('\n')).toMatch(/computed key or a credential name/);
  });

  it('does not report a local object named globalThis', () => {
    expect(messages(source("const globalThis = { fetch: (value: string): string => value };\nexport const go = globalThis.fetch('x');"))).toEqual([]);
  });

  it('refuses test support that the build reaches through a path alias', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { support } from '@support/helper';", 'src/testing/helper.ts': 'export const support = 1;' } });
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@support/*': ['src/testing/*'] } }, include: ['src/index.ts'], exclude: ['src/testing/**'] }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found.join('\n')).toContain('the build reaches the test support file packages/sample/src/testing/helper.ts through an import');
  });

  it('refuses a package manifest or a build configuration that is a link leaving the repo', () => {
    for (const name of ['package.json', 'tsconfig.build.json']) {
      const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const value = 1;' } });
      const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
      writeFileSync(join(outside, name), name === 'package.json' ? '{"name":"@neburyx-kit/sample"}' : '{"exclude":[]}');
      rmSync(join(repo.packageDir, name));
      symlinkSync(join(outside, name), join(repo.packageDir, name));
      const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
      expect(found.join('\n')).toContain('resolves outside the repo through a symbolic link');
    }
  });

  it('refuses test support reached through a path alias into a sibling workspace package', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { support } from '@other/testing/helper';" } });
    mkdirSync(join(repo.root, 'packages/other/src/testing'), { recursive: true });
    writeFileSync(join(repo.root, 'packages/other/src/testing/helper.ts'), 'export const support = 1;');
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@other/*': ['../other/src/*'] } }, include: ['src/index.ts'], exclude: ['src/testing/**'] }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found.join('\n')).toContain('the build reaches the test support file packages/other/src/testing/helper.ts through an import');
  });

  it('never lets the compiler read a source file that a link points to outside the repo', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    const target = join(outside, 'secret.ts');
    writeFileSync(target, 'export const secret = 1;');
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { secret } from './linked.ts';" } });
    symlinkSync(target, join(repo.packageDir, 'src', 'linked.ts'));
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ include: ['src/index.ts'], exclude: ['src/testing/**', 'src/**/*.test.ts', 'src/**/*.spec.ts'] }));
    const reads = vi.spyOn(ts.sys, 'readFile');
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    const readPaths = reads.mock.calls.map((call) => String(call[0]));
    reads.mockRestore();
    expect(readPaths.some((path) => path.includes('secret.ts') && !path.startsWith(repo.root))).toBe(false);
    expect(found.join('\n')).toContain('resolves outside the repo');
  });

  it('refuses a path alias to a source outside the repo, without reading it', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    writeFileSync(join(outside, 'secret.ts'), 'export const secret = 1;');
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { secret } from '@elsewhere/secret';" } });
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@elsewhere/*': [`${outside}/*`] } }, include: ['src/index.ts'] }));
    const reads = vi.spyOn(ts.sys, 'readFile');
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    const readPaths = reads.mock.calls.map((call) => String(call[0]));
    reads.mockRestore();
    expect(readPaths.some((path) => path.includes('secret.ts'))).toBe(false);
    expect(found.join('\n')).toContain('the build reaches a file outside the repo');
  });

  it('refuses a sibling package test support file that the build lists explicitly', () => {
    const repo = createTemporaryRepo({ files: { 'src/index.ts': 'export const value = 1;' } });
    mkdirSync(join(repo.root, 'packages/other/src/testing'), { recursive: true });
    writeFileSync(join(repo.root, 'packages/other/src/testing/helper.ts'), 'export const support = 1;');
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ files: ['src/index.ts', '../other/src/testing/helper.ts'] }));
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    expect(found.join('\n')).toContain('the build includes the test support file packages/other/src/testing/helper.ts');
  });

  it('refuses an alias or a listed file that targets an outside node_modules path, without reading it', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    mkdirSync(join(outside, 'node_modules/pkg'), { recursive: true });
    writeFileSync(join(outside, 'node_modules/pkg/index.ts'), 'export const secret = 1;');
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { secret } from '@elsewhere/pkg';" } });
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@elsewhere/pkg': [`${outside}/node_modules/pkg/index.ts`] } }, files: ['src/index.ts', `${outside}/node_modules/pkg/index.ts`] }));
    const reads = vi.spyOn(ts.sys, 'readFile');
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    const readPaths = reads.mock.calls.map((call) => String(call[0]));
    reads.mockRestore();
    expect(readPaths.some((path) => path.includes('node_modules/pkg/index.ts') && !path.startsWith(repo.root))).toBe(false);
    expect(found.join('\n')).toContain('the build configuration names a target outside the repo');
  });

  it('refuses an alias inherited through extends that targets an outside node_modules path, with no listed file', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    mkdirSync(join(outside, 'node_modules/pkg'), { recursive: true });
    writeFileSync(join(outside, 'node_modules/pkg/index.ts'), 'export const secret = 1;');
    const repo = createTemporaryRepo({ files: { 'src/index.ts': "export { secret } from '@elsewhere/pkg';" } });
    writeFileSync(join(repo.root, 'tsconfig.shared.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@elsewhere/pkg': [`${outside}/node_modules/pkg/index.ts`] } } }));
    writeFileSync(join(repo.packageDir, 'tsconfig.build.json'), JSON.stringify({ extends: '../../tsconfig.shared.json', include: ['src/index.ts'] }));
    const reads = vi.spyOn(ts.sys, 'readFile');
    const found = checkPackageBoundary({ packageDir: repo.packageDir, kind: 'core', repoRoot: repo.root }).map((violation) => violation.message);
    const readPaths = reads.mock.calls.map((call) => String(call[0]));
    reads.mockRestore();
    expect(readPaths.some((path) => path.includes('node_modules/pkg/index.ts') && !path.startsWith(repo.root))).toBe(false);
    expect(found.join('\n')).toContain('the build configuration names a target outside the repo');
  });
});

describe.each([
  { script: 'check-worker.ts', folder: 'grounded-answers', other: { script: 'analysis-worker.ts', folder: 'graph-analysis' } },
  { script: 'analysis-worker.ts', folder: 'graph-analysis', other: { script: 'check-worker.ts', folder: 'grounded-answers' } },
])('the worker script $script that may load a module by a computed specifier', ({ script, folder, other }) => {
  const worker = "export async function main(url: string): Promise<unknown> {\n  return await import(url);\n}";
  const found = (files: Record<string, string>, inFolder = folder): string => messages({ files }, 'core', inFolder).join('\n');

  it('refuses a computed dynamic import in another file of the same package, in a file of that name in another package, in the other exempt script placed in this package, and a computed require', () => {
    expect(found({ 'src/index.ts': worker })).toMatch(/not a string literal/);
    expect(found({ [`src/${script}`]: worker }, 'other-package')).toMatch(/not a string literal/);
    expect(found({ [`src/${other.script}`]: worker })).toMatch(/not a string literal/);
    expect(found({ [`src/${script}`]: worker }, other.folder)).toMatch(/not a string literal/);
    expect(found({ [`src/${script}`]: 'export const load = (name: string) => require(name);' })).toMatch(/not a string literal/);
  });

  it('refuses a second computed reference in the worker script, and a computed import in a nested file of that name', () => {
    expect(found({ [`src/${script}`]: `${worker}\nexport const again = (url: string) => import(url);` })).toMatch(new RegExp(`${script.replace('.', '\\.')}:\\d+ a module reference that is not a string literal`));
    expect(found({ [`src/nested/${script}`]: worker })).toMatch(/not a string literal/);
  });

  it('still reports a network, file, product or environment violation in the worker script', () => {
    const bad = found({ [`src/${script}`]: `import { readFileSync } from 'node:fs';\nimport { x } from '@neburyx/contracts';\n${worker}\nexport const k = process.env['API_KEY'];\nexport const f = fetch;\nexport const r = readFileSync;\nexport const y = x;` });
    expect(bad).toMatch(/a core package imports node:fs/);
    expect(bad).toMatch(/imports the product package @neburyx\/contracts/);
    expect(bad).toMatch(/reads process\.env/);
    expect(bad).toMatch(/uses the global fetch/);
    expect(bad).not.toMatch(/not a string literal/);
  });

  it('accepts one computed dynamic import in the worker script of the package', () => {
    expect(found({ [`src/${script}`]: worker })).toBe('');
  });
});

describe('the one file that may read and delete the process environment by a computed name', () => {
  const guard = "export function clear(env: Record<string, string | undefined> = process.env): void {\n  for (const name of Object.keys(env)) delete env[name];\n  Object.assign(process.env, {});\n}";
  const found = (files: Record<string, string>, folder = 'agent-kit'): string => messages({ files }, 'core', folder).join('\n');

  it('refuses the same reads in another file of the package, in a file of that name in another package and in a nested file of that name', () => {
    expect(found({ 'src/index.ts': guard })).toMatch(/computed key/);
    expect(found({ 'src/framework-guard.ts': guard }, 'other-package')).toMatch(/computed key/);
    expect(found({ 'src/nested/framework-guard.ts': guard })).toMatch(/computed key/);
  });

  it('accepts them in the guard file of the package', () => {
    expect(found({ 'src/framework-guard.ts': guard })).toBe('');
  });

  it('still reports a credential name read, a network or file import and a product import in the guard file', () => {
    const bad = found({ 'src/framework-guard.ts': `import { readFileSync } from 'node:fs';\nimport { x } from '@neburyx/contracts';\n${guard}\nexport const k = process.env['API_KEY'];\nexport const f = fetch;\nexport const r = readFileSync;\nexport const y = x;` });
    expect(bad).toMatch(/a core package imports node:fs/);
    expect(bad).toMatch(/imports the product package @neburyx\/contracts/);
    expect(bad).toMatch(/credential name/);
    expect(bad).toMatch(/uses the global fetch/);
  });
});
