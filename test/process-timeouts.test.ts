import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const THIS_FILE = 'test/process-timeouts.test.ts';
const MINIMUM_MS = 30_000;
const PROCESS_MODULE = /^(?:node:)?(?:child_process|worker_threads|cluster)$/u;
const WORKSPACE_SCOPE = '@neburyx-kit/';
const REGISTRATIONS = new Set(['describe', 'it', 'test', 'suite', 'beforeAll', 'beforeEach', 'afterAll', 'afterEach']);

export interface WorkspacePackage {
  readonly dir: string;
  readonly exports: Readonly<Record<string, string>>;
}

export interface Project {
  /** Source files by path from the repo root, with forward slashes. */
  readonly files: Readonly<Record<string, string>>;
  readonly packages: Readonly<Record<string, WorkspacePackage>>;
}

interface Binding {
  readonly specifier: string;
  /** The exported name imported, or `*` for a namespace, a default, a dynamic or a side-effect import. */
  readonly imported: string;
}

interface Reexport {
  readonly specifier: string;
  /** The name this file exports it as, or `*` for `export *`. */
  readonly exported: string;
  readonly imported: string;
}

interface Parsed {
  readonly imports: readonly Binding[];
  readonly reexports: readonly Reexport[];
  readonly runs: boolean;
}

const literal = (node: ts.Node | undefined): string | undefined => (node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);

function parse(path: string, text: string): Parsed {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const imports: Binding[] = [];
  const reexports: Reexport[] = [];
  let runs = false;
  const load = (specifier: string, imported: string): void => {
    imports.push({ specifier, imported });
    if (PROCESS_MODULE.test(specifier)) runs = true;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly !== true) {
      const specifier = literal(node.moduleSpecifier) ?? '';
      const bindings = node.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings) && node.importClause?.name === undefined) {
        const named = bindings.elements.filter((element) => !element.isTypeOnly);
        if (named.length === 0 && bindings.elements.length > 0) return;
        for (const element of named) load(specifier, (element.propertyName ?? element.name).text);
        if (named.length === 0) load(specifier, '*');
      } else load(specifier, '*');
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && !node.isTypeOnly) {
      const specifier = literal(node.moduleSpecifier) ?? '';
      const clause = node.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) if (!element.isTypeOnly) reexports.push({ specifier, exported: element.name.text, imported: (element.propertyName ?? element.name).text });
      } else if (clause !== undefined) reexports.push({ specifier, exported: clause.name.text, imported: '*' });
      else reexports.push({ specifier, exported: '*', imported: '*' });
      if (PROCESS_MODULE.test(specifier)) runs = true;
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      load(literal(node.moduleReference.expression) ?? '', '*');
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const specifier = literal(node.arguments[0]);
      if (specifier !== undefined) load(specifier, '*');
    } else if (ts.isIdentifier(node) && node.text === 'createProgram') runs = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { imports, reexports, runs };
}

function resolver(project: Project, parsed: ReadonlyMap<string, Parsed>): (from: string, specifier: string) => string | undefined {
  return (from, specifier) => {
    if (specifier.startsWith('.')) {
      const target = join(dirname(from), specifier).split('\\').join('/');
      return parsed.has(target) ? target : undefined;
    }
    for (const [name, workspace] of Object.entries(project.packages)) {
      if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
      const target = workspace.exports[specifier === name ? '.' : `./${specifier.slice(name.length + 1)}`];
      const path = target === undefined ? undefined : join(workspace.dir, target).split('\\').join('/');
      return path !== undefined && parsed.has(path) ? path : undefined;
    }
    return undefined;
  };
}

/** The relative or workspace specifiers a file loads that point at no source file the analysis read; each would hide a process from it. */
export function unresolvedSpecifiers(project: Project): string[] {
  const parsed = new Map(Object.entries(project.files).map(([path, text]) => [path, parse(path, text)]));
  const resolveSpecifier = resolver(project, parsed);
  return [...parsed].flatMap(([path, info]) =>
    [...info.imports.map((binding) => binding.specifier), ...info.reexports.map((reexport) => reexport.specifier)]
      .filter((specifier) => (specifier.startsWith('.') || specifier.startsWith(WORKSPACE_SCOPE)) && resolveSpecifier(path, specifier) === undefined)
      .map((specifier) => `${path}: ${specifier}`),
  );
}

/**
 * The test files that may run a process or the TypeScript compiler: those that load a process or worker module, make a program, or use an export that does, followed through relative imports, workspace packages and
 * re-exports. A file that imports only what does not run one is not named, even when a barrel it reads re-exports something that does.
 */
export function processTests(project: Project): string[] {
  const parsed = new Map(Object.entries(project.files).map(([path, text]) => [path, parse(path, text)]));
  const resolveSpecifier = resolver(project, parsed);

  const heavyExport = (module: string, name: string, seen: Set<string>): boolean => {
    const key = `${module}#${name}`;
    const info = parsed.get(module);
    if (info === undefined || seen.has(key)) return false;
    seen.add(key);
    if (info.runs) return true;
    for (const reexport of info.reexports) {
      const target = resolveSpecifier(module, reexport.specifier);
      if (target === undefined) continue;
      if (name === '*') {
        if (heavyExport(target, reexport.imported, seen)) return true;
      } else if (reexport.exported === '*') {
        if (heavyExport(target, name, seen)) return true;
      } else if (reexport.exported === name && heavyExport(target, reexport.imported, seen)) return true;
    }
    return reaches(module, seen);
  };
  const reaches = (module: string, seen: Set<string>): boolean =>
    (parsed.get(module)?.imports ?? []).some((binding) => {
      const target = resolveSpecifier(module, binding.specifier);
      return target !== undefined && heavyExport(target, binding.imported, seen);
    });

  return Object.keys(project.files)
    .filter((path) => path.endsWith('.test.ts'))
    .filter((path) => parsed.get(path)?.runs === true || reaches(path, new Set()))
    .sort();
}

const isSetConfig = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'vi' && node.expression.name.text === 'setConfig';

const rootName = (expression: ts.Expression): string | undefined => {
  let current = expression;
  while (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) current = current.expression;
  return ts.isIdentifier(current) ? current.text : undefined;
};

/** Whether a file calls `vi.setConfig` anywhere. */
export function setsTimeout(text: string): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (isSetConfig(node)) found = true;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('file.ts', text, ts.ScriptTarget.Latest, true));
  return found;
}

/**
 * The smaller of the test and hook timeouts a file sets with a top-level `vi.setConfig` call that comes before its first test, suite or hook (vitest reads the timeouts when each is registered), or undefined when it
 * sets none that applies.
 */
export function timeoutOf(text: string): number | undefined {
  const file = ts.createSourceFile('file.ts', text, ts.ScriptTarget.Latest, true);
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement)) continue;
    if (!isSetConfig(statement.expression)) {
      const root = ts.isCallExpression(statement.expression) ? rootName(statement.expression) : undefined;
      if (root !== undefined && REGISTRATIONS.has(root)) return undefined;
      continue;
    }
    const options = statement.expression.arguments[0];
    if (options === undefined || !ts.isObjectLiteralExpression(options)) return undefined;
    const read = (name: string): number | undefined => {
      for (const property of options.properties) {
        if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === name && ts.isNumericLiteral(property.initializer)) return Number(property.initializer.text.replaceAll('_', ''));
      }
      return undefined;
    };
    const test = read('testTimeout');
    const hook = read('hookTimeout');
    return test === undefined || hook === undefined ? undefined : Math.min(test, hook);
  }
  return undefined;
}

/** What is wrong with the timeouts of a project's test files: a process test with none that applies or a short one, and a test with no process that sets one. */
export function timeoutProblems(project: Project): string[] {
  const running = new Set(processTests(project));
  return Object.entries(project.files)
    .filter(([path]) => path.endsWith('.test.ts') && path !== THIS_FILE)
    .flatMap(([path, text]) => {
      const timeout = timeoutOf(text);
      if (running.has(path) && (timeout === undefined || timeout < MINIMUM_MS)) {
        return [`${path}: may run a process or the compiler, so it calls vi.setConfig({ testTimeout, hookTimeout }) of at least ${MINIMUM_MS} ms at the top, before its first test or hook`];
      }
      if (!running.has(path) && setsTimeout(text)) return [`${path}: runs no process and sets a timeout, so the default stays`];
      return [];
    });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readPackage(manifest: string, dir: string): [string, WorkspacePackage] | undefined {
  const json: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
  if (!isRecord(json) || typeof json['name'] !== 'string') return undefined;
  const declared = json['exports'] ?? (typeof json['main'] === 'string' ? { '.': json['main'] } : {});
  if (!isRecord(declared)) throw new Error(`${manifest}: exports is not a map`);
  const exports: Record<string, string> = {};
  for (const [key, value] of Object.entries(declared)) {
    if (typeof value !== 'string') throw new Error(`${manifest}: export ${key} is not a path, which this check cannot follow`);
    exports[key] = value.replace(/^\.\//u, '');
  }
  return [json['name'], { dir, exports }];
}

function readProject(): Project {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', 'dist', 'fixtures'].includes(entry.name) || entry.name.startsWith('.')) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts')) files[relative(repoRoot, path).split('\\').join('/')] = readFileSync(path, 'utf8');
    }
  };
  const packages: Record<string, WorkspacePackage> = {};
  for (const base of ['packages', 'tools']) {
    for (const entry of readdirSync(join(repoRoot, base), { withFileTypes: true })) {
      const manifest = join(repoRoot, base, entry.name, 'package.json');
      const found = entry.isDirectory() && existsSync(manifest) ? readPackage(manifest, `${base}/${entry.name}`) : undefined;
      if (found !== undefined) packages[found[0]] = found[1];
    }
  }
  for (const folder of ['test', 'packages', 'tools']) walk(join(repoRoot, folder));
  return { files, packages };
}

const SPAWN = "import { spawnSync } from 'node:child_process';\nexport const run = () => spawnSync('git', ['--version']);\n";
const TIMED = 'vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });';
const USE = "import { run } from '@kit/helper';\nexport const x = run;\n";

const planted = (files: Record<string, string>): Project => ({
  files: { 'packages/helper/src/helper.ts': SPAWN, 'packages/helper/src/index.ts': "export { run } from './helper.ts';\nexport const label = 'x';\n", ...files },
  packages: { '@kit/helper': { dir: 'packages/helper', exports: { '.': 'src/index.ts' } } },
});

describe('the test files that run a process', () => {
  it('each set a timeout of at least 30 s for their tests and hooks, and no other test file sets one', () => {
    expect(timeoutProblems(readProject())).toEqual([]);
  });

  it('are all found: every relative or workspace specifier in the repo resolves to a source file', () => {
    expect(unresolvedSpecifiers(readProject())).toEqual([]);
  });

  it('keep the default timeout in the vitest configuration', () => {
    expect(readFileSync(join(repoRoot, 'vitest.config.ts'), 'utf8')).not.toMatch(/Timeout/u);
  });

  it('are found when they load a process module in any way, make a program, or use a helper that does', () => {
    const found = processTests(
      planted({
        'packages/a/src/direct.test.ts': "import { spawnSync } from 'node:child_process';\nexport const x = spawnSync;\n",
        'packages/a/src/worker.test.ts': "const load = () => import('node:worker_threads');\nexport const x = load;\n",
        'packages/a/src/cluster.test.ts': "import cluster from 'node:cluster';\nexport const x = cluster;\n",
        'packages/a/src/equals.test.ts': "import cp = require('node:child_process');\nexport const x = cp;\n",
        'packages/a/src/require.test.ts': "const cp = require('node:child_process');\nexport const x = cp;\n",
        'packages/a/src/program.test.ts': "import ts from 'typescript';\nexport const x = ts.createProgram([], {});\n",
        'packages/a/src/named-program.test.ts': "import { createProgram } from 'typescript';\nexport const x = createProgram;\n",
      }),
    );
    expect(found).toEqual(['packages/a/src/cluster.test.ts', 'packages/a/src/direct.test.ts', 'packages/a/src/equals.test.ts', 'packages/a/src/named-program.test.ts', 'packages/a/src/program.test.ts', 'packages/a/src/require.test.ts', 'packages/a/src/worker.test.ts']);
  });

  it('are found when they reach a helper that does, by a named, namespace, dynamic, default, side-effect or relative import or a re-export of any form', () => {
    const found = processTests(
      planted({
        'packages/helper/src/inner.ts': "export { run } from './helper.ts';\n",
        'packages/helper/src/barrel.ts': "export * as tools from './inner.ts';\nexport { run as default } from './helper.ts';\n",
        'packages/a/src/helper.ts': "import { run } from '@kit/helper';\nexport const again = run;\n",
        'packages/a/src/relative.test.ts': "import { again } from './helper.ts';\nexport const x = again;\n",
        'packages/a/src/named.test.ts': USE,
        'packages/a/src/namespace.test.ts': "import * as api from '@kit/helper';\nexport const x = api;\n",
        'packages/a/src/dynamic.test.ts': "export const load = () => import('@kit/helper');\n",
        'packages/a/src/side-effect.test.ts': "import './helper.ts';\n",
        'packages/a/src/empty-braces.test.ts': "import {} from './helper.ts';\n",
        'packages/a/src/export-ns.test.ts': "import { tools } from '../../helper/src/barrel.ts';\nexport const x = tools;\n",
        'packages/a/src/default.test.ts': "import run from '../../helper/src/barrel.ts';\nexport const x = run;\n",
        'packages/a/src/cycle-a.ts': "import { b } from './cycle-b.ts';\nimport { again } from './helper.ts';\nexport const a = [b, again];\n",
        'packages/a/src/cycle-b.ts': "import { a } from './cycle-a.ts';\nexport const b = a;\n",
        'packages/a/src/cycle.test.ts': "import { b } from './cycle-b.ts';\nexport const x = b;\n",
      }),
    );
    expect(found).toEqual(['packages/a/src/cycle.test.ts', 'packages/a/src/default.test.ts', 'packages/a/src/dynamic.test.ts', 'packages/a/src/empty-braces.test.ts', 'packages/a/src/export-ns.test.ts', 'packages/a/src/named.test.ts', 'packages/a/src/namespace.test.ts', 'packages/a/src/relative.test.ts', 'packages/a/src/side-effect.test.ts']);
  });

  it('are not found when they import only what does not run a process, a type, or a cycle that reaches none', () => {
    const found = processTests(
      planted({
        'packages/helper/src/label.ts': "export const label = 'x';\n",
        'packages/helper/src/safe.ts': "export { label } from './label.ts';\n",
        'packages/a/src/label.test.ts': "import { label } from '@kit/helper';\nexport const x = label;\n",
        'packages/a/src/type.test.ts': "import type { run } from '@kit/helper';\nimport { type run as other } from '@kit/helper';\nexport type X = typeof run | typeof other;\n",
        'packages/a/src/type-reexport.test.ts': "import { x } from './type-reexport.ts';\nexport const y = x;\n",
        'packages/a/src/type-reexport.ts': "export type { run } from '@kit/helper';\nexport type * from '@kit/helper';\nexport const x = 1;\n",
        'packages/a/src/plain.test.ts': "import { join } from 'node:path';\nexport const x = join;\n",
        'packages/a/src/loop-a.ts': "import { b } from './loop-b.ts';\nexport const a = b;\n",
        'packages/a/src/loop-b.ts': "import { a } from './loop-a.ts';\nexport const b = a;\n",
        'packages/a/src/loop.test.ts': "import { a } from './loop-a.ts';\nexport const x = a;\n",
        'packages/a/src/safe.test.ts': "import { label } from '../../helper/src/safe.ts';\nexport const x = label;\n",
      }),
    );
    expect(found).toEqual([]);
  });

  it('name a specifier that points at no source file: a missing file, a missing subpath, an unknown package in scope, an export whose file was not read', () => {
    const project = planted({
      'packages/a/src/missing.test.ts': "import { x } from './gone.js';\nimport { y } from '@neburyx-kit/helper/other';\nimport { z } from '@neburyx-kit/unknown';\nimport { v } from '@neburyx-kit/ghost';\nimport { u } from 'zod';\nexport const w = [x, y, z, v, u];\n",
    });
    const scoped: Project = { files: project.files, packages: { '@neburyx-kit/helper': { dir: 'packages/helper', exports: { '.': 'src/index.ts' } }, '@neburyx-kit/ghost': { dir: 'packages/ghost', exports: { '.': 'src/index.ts' } } } };
    expect(unresolvedSpecifiers(scoped)).toEqual(['packages/a/src/missing.test.ts: ./gone.js', 'packages/a/src/missing.test.ts: @neburyx-kit/helper/other', 'packages/a/src/missing.test.ts: @neburyx-kit/unknown', 'packages/a/src/missing.test.ts: @neburyx-kit/ghost']);
  });

  it('fail the check when one has no timeout that applies, a short one, only one of the two, or a late or hidden one, or when a file with no process sets one', () => {
    const problems = timeoutProblems(
      planted({
        'packages/a/src/none.test.ts': USE,
        'packages/a/src/short.test.ts': `${USE}vi.setConfig({ testTimeout: 5_000, hookTimeout: 60_000 });\n`,
        'packages/a/src/test-only.test.ts': `${USE}vi.setConfig({ testTimeout: 60_000 });\n`,
        'packages/a/src/late.test.ts': `${USE}afterEach(() => undefined);\n${TIMED}\n`,
        'packages/a/src/late-it.test.ts': `${USE}it.each([1])('x', () => undefined);\n${TIMED}\n`,
        'packages/a/src/inside.test.ts': `${USE}describe('x', () => {\n  ${TIMED}\n});\n`,
        'packages/a/src/comment.test.ts': `${USE}// ${TIMED}\n`,
        'packages/a/src/string.test.ts': `${USE}export const text = '${TIMED}';\n`,
        'packages/a/src/good.test.ts': `${USE}${TIMED}\n`,
        'packages/a/src/after-imports.test.ts': `${USE}export const z = 1;\n${TIMED}\ndescribe('x', () => undefined);\n`,
        'packages/a/src/plain.test.ts': `export const x = 1;\n${TIMED}\n`,
        'packages/a/src/plain-inside.test.ts': `export const x = 1;\ndescribe('x', () => {\n  ${TIMED}\n});\n`,
        'packages/a/src/default.test.ts': 'export const x = 1;\n',
      }),
    );
    expect(problems.map((problem) => problem.split(':')[0]).sort()).toEqual(
      ['comment', 'inside', 'late-it', 'late', 'none', 'plain-inside', 'plain', 'short', 'string', 'test-only'].map((name) => `packages/a/src/${name}.test.ts`).sort(),
    );
  });

  it('read the numbers written with separators', () => {
    expect(timeoutOf(TIMED)).toBe(60_000);
    expect(timeoutOf('vi.setConfig({ testTimeout: 120000, hookTimeout: 30_000 });')).toBe(30_000);
    expect(timeoutOf('export const x = 1;')).toBeUndefined();
  });
});
