import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPackageBoundary } from '@neburyx-kit/package-boundary';
import ts from 'typescript';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const PROCESS_MODULES = new Set(['process', 'node:process']);
const literalOf = (node: ts.Node | undefined): string | undefined => (node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);

/**
 * A walk over the source that flags every way to reach `env` that the shared parser does not follow: `.env` or `['env']` taken off `process`, off a `.process` property (`globalThis.process`), off a name
 * bound to either (`const runtime = process`, an import of `node:process`, a `require` of it), off `import.meta`, a destructured `env`, and an import of `env` from the process module.
 */
const envReachesIn = (fileName: string, text: string): number[] => {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const aliases = new Set<string>();
  const isRequireOfProcess = (node: ts.Node | undefined): boolean => node !== undefined && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require' && PROCESS_MODULES.has(literalOf(node.arguments[0]) ?? '');
  const isProcessy = (node: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(node)) return isProcessy(node.expression);
    if (ts.isIdentifier(node)) return node.text === 'process' || aliases.has(node.text);
    if (ts.isPropertyAccessExpression(node)) return node.name.text === 'process';
    if (ts.isElementAccessExpression(node)) return literalOf(node.argumentExpression) === 'process';
    return isRequireOfProcess(node);
  };
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && isProcessy(node.initializer)) aliases.add(node.name.text);
    if (ts.isImportDeclaration(node) && PROCESS_MODULES.has(literalOf(node.moduleSpecifier) ?? '')) {
      const bindings = node.importClause?.namedBindings;
      if (node.importClause?.name !== undefined) aliases.add(node.importClause.name.text);
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) aliases.add(bindings.name.text);
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && PROCESS_MODULES.has(literalOf(node.moduleReference.expression) ?? '')) aliases.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  // an alias of an alias is found on the second pass
  collect(source);
  collect(source);
  const lines: number[] = [];
  const flag = (node: ts.Node): void => void lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
  const isMeta = (node: ts.Expression): boolean => ts.isMetaProperty(node);
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'env' && (isProcessy(node.expression) || isMeta(node.expression))) flag(node);
    if (ts.isElementAccessExpression(node) && literalOf(node.argumentExpression) === 'env' && (isProcessy(node.expression) || isMeta(node.expression))) flag(node);
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer !== undefined && (isProcessy(node.initializer) || isMeta(node.initializer)) && node.name.elements.some((element) => (element.propertyName ?? element.name).getText(source) === 'env')) flag(node);
    if (ts.isImportDeclaration(node) && PROCESS_MODULES.has(literalOf(node.moduleSpecifier) ?? '')) {
      const bindings = node.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings) && bindings.elements.some((element) => (element.propertyName ?? element.name).text === 'env')) flag(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
};

const isProduction = (name: string): boolean => name.endsWith('.ts') && !name.endsWith('.test.ts');

/**
 * Every environment read of the production files of a package folder, whatever the key and however the process is reached: the shared package-boundary check, run as it runs for the one package
 * that may read variables (the check for a core package lets a read of a plain name such as `TZ` pass, which this package may not do either), and the walk above for the forms the shared parser does not follow.
 */
const environmentReadsIn = (packageDir: string): string[] => {
  const folder = join(packageDir, 'src');
  const shared = checkPackageBoundary({ packageDir, kind: 'provider' })
    .filter((violation) => violation.message.includes('reads process.env'))
    .map((violation) => `${violation.file}: ${violation.message}`);
  const walked = readdirSync(folder)
    .filter(isProduction)
    .flatMap((name) => envReachesIn(name, readFileSync(join(folder, name), 'utf8')).map((line) => `${name}:${line}: reaches env`));
  return [...shared, ...walked];
};

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

const sampleReads = (source: string, file = 'src/index.ts'): string[] => {
  const root = mkdtempSync(join(tmpdir(), 'grounded-environment-'));
  made.push(root);
  const packageDir = join(root, 'packages', 'sample');
  mkdirSync(join(packageDir, 'src'), { recursive: true });
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@neburyx-kit/llm-providers', dependencies: {} }));
  writeFileSync(join(packageDir, 'tsconfig.build.json'), JSON.stringify({ exclude: ['src/**/*.test.ts'] }));
  writeFileSync(join(packageDir, file), source);
  return environmentReadsIn(packageDir);
};

describe('the scan of environment reads', () => {
  it.each([
    ['a plain read', "export const zone = process.env['TZ'];"],
    ['a read of a process imported under another name', "import runtimeProcess from 'node:process';\nexport const zone = runtimeProcess.env.TZ;"],
    ['a read through a namespace import', "import * as runtime from 'node:process';\nexport const zone = runtime.env['TZ'];"],
    ['an imported env', "import { env } from 'node:process';\nexport const zone = env.TZ;"],
    ['a destructured env', 'export const { env } = process;'],
    ['a computed key', "export const read = (key: string) => process.env[key];"],
    ['a read through globalThis.process', "export const zone = globalThis.process.env.TZ;"],
    ['a read through an alias of process', "const runtime = process;\nexport const zone = runtime.env.TZ;"],
    ['a read through an alias of an alias', "const first = globalThis.process;\nconst second = first;\nexport const zone = second.env['TZ'];"],
    ['a read through import.meta', 'export const zone = import.meta.env.TZ;'],
    ['a destructured env off an alias', "const runtime = process;\nexport const { env: variables } = runtime;"],
    ['a required process', "const runtime = require('node:process');\nexport const zone = runtime.env.TZ;"],
  ])('catches %s', (_label, source) => {
    expect(sampleReads(source).length).toBeGreaterThan(0);
  });

  it('lets a file with no environment read pass, and a test file read the time zone', () => {
    expect(sampleReads('export const value = 1;')).toEqual([]);
    expect(sampleReads("export const zone = process.env['TZ'];", 'src/zone.test.ts')).toEqual([]);
  });
});

describe('the production sources of the package', () => {
  it('read no environment variable, whatever the name or the way the process is reached', () => {
    expect(environmentReadsIn(fileURLToPath(new URL('..', import.meta.url)))).toEqual([]);
  });
});
