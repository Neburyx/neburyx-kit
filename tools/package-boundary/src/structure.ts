import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import type { Violation } from './check.ts';
import { createMemoryHost } from './contained-host.ts';
import { isInside } from './paths.ts';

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
  // Exactly the package folder and the kind: no spread, no extra option such as a different checkout root.
  const names = argument.properties.map((property) => (ts.isPropertyAssignment(property) ? property.name.getText() : undefined));
  if (names.length !== 2 || !names.includes('packageDir') || !names.includes('kind')) return false;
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

const BRANCH_OPERATORS = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken];

function isBranching(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) ||
    ts.isConditionalExpression(node) ||
    ts.isSwitchStatement(node) ||
    ts.isTryStatement(node) ||
    ts.isReturnStatement(node) ||
    ts.isThrowStatement(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node) ||
    (ts.isBinaryExpression(node) && BRANCH_OPERATORS.includes(node.operatorToken.kind))
  );
}

function containsExit(node: ts.Node): boolean {
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, (child) => (containsExit(child) ? true : undefined)) ?? false;
}

// An earlier statement in the same block that can return or throw keeps the call from running.
function exitsBefore(block: ts.Node, child: ts.Node): boolean {
  if (!ts.isBlock(block)) return false;
  const index = block.statements.findIndex((statement) => statement === child);
  return block.statements.slice(0, Math.max(index, 0)).some(containsExit);
}

const SKIPPING_MODIFIERS = new Set(['skip', 'todo', 'skipIf', 'runIf', 'fails', 'only']);

function isSkippingCall(node: ts.Node): boolean {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && SKIPPING_MODIFIERS.has(node.expression.name.text);
}

// The check must run unconditionally inside a plain vitest `it` or `test`: no skipped, todo or conditional suite above it,
// and no branch, short-circuit or early exit between the call and the test body.
function isInsideTest(checker: ts.TypeChecker, node: ts.Node): boolean {
  let inTestBody = false;
  for (let child: ts.Node = node, parent: ts.Node | undefined = node.parent; parent; child = parent, parent = parent.parent) {
    if (isSkippingCall(parent)) return false;
    if (ts.isCallExpression(parent) && isSkippingCall(parent.expression)) return false;
    if (isBranching(parent) || exitsBefore(parent, child)) return false;
    if (ts.isCallExpression(parent) && isVitestTestCall(checker, parent) && parent.arguments.includes(child as ts.Expression)) inTestBody = true;
  }
  return inTestBody;
}

function callsBoundaryCheck(text: string): boolean {
  const fileName = 'boundary.test.ts';
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const options: ts.CompilerOptions = { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest };
  const checker = ts.createProgram([fileName], options, createMemoryHost(options, fileName, source)).getTypeChecker();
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
  if (!isInside(repoRoot, packagesFolder)) return [{ file: 'packages', message: 'the packages folder is a symbolic link that resolves outside the repo' }];
  const violations: Violation[] = [];
  for (const name of readdirSync(packagesFolder)) {
    const folder = join(packagesFolder, name);
    const entry = lstatSync(folder);
    if (entry.isSymbolicLink() && !isInside(repoRoot, folder)) {
      violations.push({ file: `packages/${name}`, message: 'the package entry is a symbolic link that resolves outside the repo' });
      continue;
    }
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) continue;
    const testPath = join(folder, BOUNDARY_TEST_PATH);
    if (!existsSync(testPath)) violations.push({ file: `packages/${name}`, message: `has no ${BOUNDARY_TEST_PATH}` });
    else if (!isInside(repoRoot, testPath)) violations.push({ file: `packages/${name}/${BOUNDARY_TEST_PATH}`, message: 'the boundary test is a symbolic link that resolves outside the repo' });
    else if (!callsBoundaryCheck(readFileSync(testPath, 'utf8'))) violations.push({ file: `packages/${name}/${BOUNDARY_TEST_PATH}`, message: 'does not call assertPackageBoundary' });
  }
  return violations;
}
