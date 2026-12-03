import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

interface SourceFile {
  /** Relative to the source folder, with forward slashes. */
  readonly path: string;
  readonly text: string;
}

interface Violation {
  readonly file: string;
  readonly line: number;
  readonly reason: string;
}

const LOADER = 'framework-guard-load';
const GUARD = 'framework-guard';
const GUARD_CALL = 'clearTracingVariables';
const TURN_FILES = ['agent-run.ts'];
const STACK = /^(?:(?:langchain|deepagents|langsmith)(?:\/|$)|@langchain\/)/u;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;

const isProduction = (path: string): boolean => !TEST_FILE.test(path) && !path.split('/').includes('testing') && !path.endsWith('.d.ts') && /\.[cm]?[jt]s$/u.test(path);
const withoutExtension = (path: string): string => path.replace(/\.[cm]?[jt]sx?$/u, '');
/** Whether a relative specifier written in `from` names the module `target` (given without extension, from the source folder). */
const names = (from: string, specifier: string, target: string): boolean => specifier.startsWith('.') && withoutExtension(posix.normalize(posix.join(posix.dirname(from), specifier))) === target;

const literal = (node: ts.Node | undefined): string | undefined => (node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);

interface Load {
  readonly specifier: string;
  readonly line: number;
  /** A static import or re-export runs in the order written; a dynamic load, or a computed one, runs when it is reached. */
  readonly kind: 'static' | 'dynamic' | 'computed';
}

function requireNames(file: ts.SourceFile): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === 'createRequire') found.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** What a file loads at run time: type-only imports and re-exports load nothing. */
function loadsOf(file: ts.SourceFile): Load[] {
  const loads: Load[] = [];
  const requires = requireNames(file);
  const at = (node: ts.Node): number => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const isLoaderCall = (callee: ts.Expression): boolean => {
    if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (ts.isIdentifier(callee)) return callee.text === 'require' || requires.has(callee.text);
    return ts.isCallExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'createRequire';
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly !== true) loads.push({ specifier: literal(node.moduleSpecifier) ?? '', line: at(node), kind: 'static' });
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && !node.isTypeOnly) loads.push({ specifier: literal(node.moduleSpecifier) ?? '', line: at(node), kind: 'static' });
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) loads.push({ specifier: literal(node.moduleReference.expression) ?? '', line: at(node), kind: 'static' });
    else if (ts.isCallExpression(node) && isLoaderCall(node.expression)) {
      const specifier = literal(node.arguments[0]);
      loads.push({ specifier: specifier ?? '', line: at(node), kind: specifier === undefined ? 'computed' : 'dynamic' });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return loads;
}

/** The names a file imports from the guard module, by local name. */
function guardBindings(file: ts.SourceFile, path: string): Set<string> {
  const found = new Set<string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly === true) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!names(path, literal(statement.moduleSpecifier) ?? '', GUARD) || bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) if (!element.isTypeOnly && (element.propertyName ?? element.name).text === GUARD_CALL) found.add(element.name.text);
  }
  return found;
}

/** Whether the file calls the guard's function: at the top level only, or anywhere, outside a function that is never called by name here when `topLevelOnly`. */
function callsGuard(file: ts.SourceFile, bound: ReadonlySet<string>, topLevelOnly: boolean): boolean {
  if (bound.size === 0) return false;
  const isCall = (node: ts.Node): boolean => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && bound.has(node.expression.text);
  if (topLevelOnly) return file.statements.some((statement) => ts.isExpressionStatement(statement) && isCall(statement.expression));
  let found = false;
  const visit = (node: ts.Node): void => {
    if (isCall(node)) found = true;
    else ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/**
 * What keeps the framework from seeing the tracing variables: a file of the package that loads the framework begins with the import of the load module, the load module calls the guard at its top level and loads nothing
 * else, the file that starts a turn calls the guard, and nothing loads the framework by a dynamic, computed or `require` load.
 */
function checkFrameworkGuard(files: readonly SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  const fail = (file: string, line: number, reason: string): void => void violations.push({ file, line, reason });
  const production = files.filter((file) => isProduction(file.path));
  const parsed = new Map(production.map((file) => [file.path, ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true)]));

  const loader = production.find((file) => withoutExtension(file.path) === LOADER);
  const loaderAst = loader === undefined ? undefined : parsed.get(loader.path);
  if (loader === undefined || loaderAst === undefined) fail(`${LOADER}.ts`, 1, 'the module that clears the tracing variables before the framework is loaded is missing');
  else {
    if (!callsGuard(loaderAst, guardBindings(loaderAst, loader.path), true)) fail(loader.path, 1, `the load module must import ${GUARD_CALL} from the guard and call it at the top of the module`);
    for (const load of loadsOf(loaderAst)) if (!names(loader.path, load.specifier, GUARD)) fail(loader.path, load.line, 'the load module loads only the guard, so that nothing of the framework runs before it');
  }

  for (const file of production) {
    const ast = parsed.get(file.path);
    if (ast === undefined || file === loader) continue;
    const loads = loadsOf(ast);
    for (const load of loads) {
      if (load.kind === 'computed') fail(file.path, load.line, 'a load whose module is computed cannot be checked, so the package makes none');
      else if (STACK.test(load.specifier) && load.kind === 'dynamic') fail(file.path, load.line, 'the framework is loaded only by a static import that follows the load module');
    }
    const statics = loads.filter((load) => load.kind === 'static');
    const stack = statics.find((load) => STACK.test(load.specifier));
    if (stack !== undefined && !(statics[0] !== undefined && names(file.path, statics[0].specifier, LOADER))) fail(file.path, stack.line, 'loads the framework, so its first import must be the load module, which clears the tracing variables');
    if (TURN_FILES.includes(file.path) && !callsGuard(ast, guardBindings(ast, file.path), false)) fail(file.path, 1, `must import ${GUARD_CALL} from the guard and call it when a turn starts`);
  }
  for (const path of TURN_FILES) if (!production.some((file) => file.path === path)) fail(path, 1, 'the file that starts a turn is missing, so the check cannot hold');
  return violations;
}

function packageSource(dir: string, root: string = dir): SourceFile[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? packageSource(path, root) : [{ path: path.slice(root.length + 1).split('\\').join('/'), text: readFileSync(path, 'utf8') }];
  });
}

const GOOD_LOADER: SourceFile = { path: `${LOADER}.ts`, text: `import { ${GUARD_CALL} } from './${GUARD}.ts';\n\n${GUARD_CALL}();\n` };
const GOOD_TURN: SourceFile = { path: 'agent-run.ts', text: `import './${LOADER}.ts';\nimport { createDeepAgent } from 'deepagents';\nimport { ${GUARD_CALL} } from './${GUARD}.ts';\nexport async function runAgent() {\n  ${GUARD_CALL}();\n  return createDeepAgent;\n}\n` };
const BASE: readonly SourceFile[] = [GOOD_LOADER, GOOD_TURN];
const reasons = (files: readonly SourceFile[]): string => checkFrameworkGuard(files).map((violation) => `${violation.file}:${violation.line} ${violation.reason}`).join('\n');
const withFile = (file: SourceFile): SourceFile[] => [...BASE, file];

describe('the guard stays in force over the package source', () => {
  it('finds no violation in the package as it is', () => {
    expect(checkFrameworkGuard(packageSource(fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/u, '')))).toEqual([]);
  });

  it('passes the model files', () => {
    expect(checkFrameworkGuard(BASE)).toEqual([]);
  });

  it.each([
    ['a static import', "import { x } from 'deepagents';\nexport const y = x;\n"],
    ['a sub-path import', "import { x } from 'langchain/agents';\nexport const y = x;\n"],
    ['a scoped package import', "import { x } from '@langchain/core/messages';\nexport const y = x;\n"],
    ['a bare import', "import 'deepagents';\n"],
    ['a client sub-path import', "import { x } from 'langsmith/client';\nexport const y = x;\n"],
    ['a re-export', "export { x } from 'langchain';\n"],
    ['an import = require', "import x = require('langchain');\nexport const y = x;\n"],
  ])('finds a file with %s of the framework and no load module before it', (_name, text) => {
    expect(reasons(withFile({ path: 'planted.ts', text }))).toContain('planted.ts:1 loads the framework, so its first import must be the load module');
  });

  it('finds a file whose first import is something else, or a load module of the same name elsewhere', () => {
    expect(reasons(withFile({ path: 'planted.ts', text: `import { z } from 'zod';\nimport './${LOADER}.ts';\nimport { x } from 'langchain';\nexport const y = x + z;\n` }))).toContain('planted.ts');
    expect(reasons(withFile({ path: 'nested/planted.ts', text: `import './${LOADER}.ts';\nimport { x } from 'langchain';\nexport const y = x;\n` }))).toContain('nested/planted.ts');
  });

  it('accepts a file whose first import is the load module, written from a subfolder', () => {
    expect(reasons(withFile({ path: 'nested/planted.ts', text: `import '../${LOADER}.ts';\nimport { x } from 'langchain';\nexport const y = x;\n` }))).toBe('');
  });

  it.each([
    ['a dynamic import', "export const load = () => import('langchain');\n"],
    ['a require call', "const load = require('deepagents');\nexport const x = load;\n"],
    ['a createRequire call', "import { createRequire } from 'node:module';\nconst r = createRequire(import.meta.url);\nexport const x = r('langchain');\n"],
  ])('refuses %s of the framework', (_name, text) => {
    expect(reasons(withFile({ path: 'planted.ts', text }))).toContain('only by a static import');
  });

  it('refuses a load whose module is computed', () => {
    expect(reasons(withFile({ path: 'planted.ts', text: "export const load = (name: string) => import(name);\n" }))).toContain('a load whose module is computed');
  });

  it.each([
    ['langchain-other'],
    ['langsmith-fake'],
    ['@langchainish/x'],
  ])('does not take %s for the framework', (name) => {
    expect(reasons(withFile({ path: 'planted.ts', text: `import { x } from '${name}';\nexport const y = x;\n` }))).toBe('');
  });

  it('does not count a type-only import or re-export as a load', () => {
    expect(reasons(withFile({ path: 'planted.ts', text: "import type { X } from 'langchain';\nexport type { Y } from '@langchain/core/messages';\nexport type Z = X;\n" }))).toBe('');
  });

  it('does not check tests or the testing folder', () => {
    expect(reasons([...BASE, { path: 'planted.test.ts', text: "import { x } from 'langchain';\nexport const y = x;\n" }, { path: 'testing/index.ts', text: "export { x } from 'langchain';\n" }])).toBe('');
  });

  it.each([
    ['no call', `import { ${GUARD_CALL} } from './${GUARD}.ts';\n`, 'at the top of the module'],
    ['a call that is only a comment', `import { ${GUARD_CALL} } from './${GUARD}.ts';\n// ${GUARD_CALL}();\n`, 'at the top of the module'],
    ['a call of a function of the same name that is not the guard\'s', `import { other } from './${GUARD}.ts';\nfunction ${GUARD_CALL}() {}\n${GUARD_CALL}();\nexport const x = other;\n`, 'at the top of the module'],
    ['a call inside a function that is never run', `import { ${GUARD_CALL} } from './${GUARD}.ts';\nfunction later() {\n  ${GUARD_CALL}();\n}\nexport const x = later;\n`, 'at the top of the module'],
    ['a call of the guard of another module', `import { ${GUARD_CALL} } from './elsewhere.ts';\n${GUARD_CALL}();\n`, 'at the top of the module'],
    ['another import beside the guard', `import { ${GUARD_CALL} } from './${GUARD}.ts';\nimport { z } from 'zod';\n${GUARD_CALL}();\nexport const x = z;\n`, 'loads only the guard'],
  ])('finds a load module with %s', (_name, text, reason) => {
    expect(checkFrameworkGuard([{ path: `${LOADER}.ts`, text }, GOOD_TURN]).map((violation) => violation.reason)).toContainEqual(expect.stringContaining(reason));
  });

  it('finds a missing load module and a missing turn file', () => {
    expect(reasons([GOOD_TURN])).toContain('the module that clears the tracing variables');
    expect(reasons([GOOD_LOADER])).toContain('the file that starts a turn is missing');
  });

  it.each([
    ['only names the guard\'s function', `import './${LOADER}.ts';\nimport { createDeepAgent } from 'deepagents';\nimport { ${GUARD_CALL} } from './${GUARD}.ts';\nexport const names = [${GUARD_CALL}];\nexport const x = createDeepAgent;\n`],
    ['does not import it', `import './${LOADER}.ts';\nimport { createDeepAgent } from 'deepagents';\nexport const x = createDeepAgent;\n`],
    ['calls a function of the same name from elsewhere', `import './${LOADER}.ts';\nimport { createDeepAgent } from 'deepagents';\nimport { ${GUARD_CALL} } from './elsewhere.ts';\nexport const x = [createDeepAgent, ${GUARD_CALL}()];\n`],
  ])('finds a turn file that %s', (_name, text) => {
    expect(reasons([GOOD_LOADER, { path: 'agent-run.ts', text }])).toContain('must import clearTracingVariables from the guard and call it when a turn starts');
  });
});
