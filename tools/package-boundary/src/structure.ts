import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import type { Violation } from './check.ts';

export const BOUNDARY_TEST_PATH = join('src', 'package-boundary.test.ts');
const CHECK_FUNCTION = 'assertPackageBoundary';
const CHECK_MODULE = '@neburyx-kit/package-boundary';

function resolvedToSharedCheck(checker: ts.TypeChecker, callee: ts.Identifier): boolean {
  const declaration = checker.getSymbolAtLocation(callee)?.declarations?.[0];
  if (!declaration || !ts.isImportSpecifier(declaration)) return false;
  const importDeclaration = declaration.parent.parent.parent;
  return (declaration.propertyName ?? declaration.name).text === CHECK_FUNCTION && ts.isStringLiteral(importDeclaration.moduleSpecifier) && importDeclaration.moduleSpecifier.text === CHECK_MODULE;
}

const PACKAGE_FOLDER_FORMS = [/^fileURLToPath\(\s*new URL\(\s*'\.\.'\s*,\s*import\.meta\.url\s*\)\s*\)$/, /^(resolve|join)\(\s*import\.meta\.dirname\s*,\s*'\.\.'\s*\)$/];
const ALLOWED_KINDS = new Set(['core', 'provider']);

function propertyInitializer(argument: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const property of argument.properties) {
    if (ts.isPropertyAssignment(property) && property.name.getText() === name) return property.initializer;
  }
  return undefined;
}

function hasPackageFolderAndKind(argument: ts.Expression | undefined): boolean {
  if (!argument || !ts.isObjectLiteralExpression(argument)) return false;
  const folder = propertyInitializer(argument, 'packageDir');
  const kind = propertyInitializer(argument, 'kind');
  return folder !== undefined && PACKAGE_FOLDER_FORMS.some((form) => form.test(folder.getText())) && kind !== undefined && ts.isStringLiteral(kind) && ALLOWED_KINDS.has(kind.text);
}

function isVitestTestCall(checker: ts.TypeChecker, call: ts.CallExpression): boolean {
  if (!ts.isIdentifier(call.expression) || (call.expression.text !== 'it' && call.expression.text !== 'test')) return false;
  const declaration = checker.getSymbolAtLocation(call.expression)?.declarations?.[0];
  if (!declaration || !ts.isImportSpecifier(declaration)) return false;
  const moduleSpecifier = declaration.parent.parent.parent.moduleSpecifier;
  return ts.isStringLiteral(moduleSpecifier) && moduleSpecifier.text === 'vitest';
}

function isInsideTest(checker: ts.TypeChecker, node: ts.Node): boolean {
  for (let parent: ts.Node | undefined = node.parent; parent; parent = parent.parent) {
    if (ts.isCallExpression(parent) && isVitestTestCall(checker, parent)) return true;
  }
  return false;
}

function callsBoundaryCheck(text: string): boolean {
  const fileName = 'boundary.test.ts';
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const options: ts.CompilerOptions = { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (requested, languageVersion, onError, shouldCreate) => (requested === fileName ? source : original(requested, languageVersion, onError, shouldCreate));
  const checker = ts.createProgram([fileName], options, host).getTypeChecker();
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && resolvedToSharedCheck(checker, node.expression) && hasPackageFolderAndKind(node.arguments[0]) && isInsideTest(checker, node)) found = true;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

export function checkRepoStructure(repoRoot: string): Violation[] {
  const packagesFolder = join(repoRoot, 'packages');
  if (!existsSync(packagesFolder)) return [];
  const violations: Violation[] = [];
  for (const entry of readdirSync(packagesFolder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const testPath = join(packagesFolder, entry.name, BOUNDARY_TEST_PATH);
    if (!existsSync(testPath)) violations.push({ file: `packages/${entry.name}`, message: `has no ${BOUNDARY_TEST_PATH}` });
    else if (!callsBoundaryCheck(readFileSync(testPath, 'utf8'))) violations.push({ file: `packages/${entry.name}/${BOUNDARY_TEST_PATH}`, message: 'does not call assertPackageBoundary' });
  }
  return violations;
}
