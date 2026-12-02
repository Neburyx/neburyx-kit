import ts from 'typescript';

export interface ModuleReference {
  readonly specifier: string | undefined;
  readonly line: number;
}

export interface SourceFacts {
  readonly references: readonly ModuleReference[];
  readonly globals: readonly { readonly name: string; readonly line: number }[];
  readonly environmentReads: readonly { readonly name: string | undefined; readonly line: number }[];
}

const TRACKED_GLOBALS = new Set(['fetch', 'XMLHttpRequest', 'WebSocket']);
const PROCESS_MODULES = new Set(['process', 'node:process']);

function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function literalText(node: ts.Node | undefined): string | undefined {
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
}

function accessesEnv(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): boolean {
  return ts.isPropertyAccessExpression(node) ? node.name.text === 'env' : literalText(node.argumentExpression) === 'env';
}

function isPropertyName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isPropertyDeclaration(parent) && parent.name === node)
  );
}

function createChecker(fileName: string, source: ts.SourceFile): ts.TypeChecker {
  const options: ts.CompilerOptions = { noLib: true, noResolve: true, types: [], allowJs: true, target: ts.ScriptTarget.Latest };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (requested, languageVersion, onError, shouldCreate) => (requested === fileName ? source : original(requested, languageVersion, onError, shouldCreate));
  return ts.createProgram([fileName], options, host).getTypeChecker();
}

function isLocallyBound(checker: ts.TypeChecker, source: ts.SourceFile, node: ts.Identifier): boolean {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol?.declarations?.some((declaration) => declaration.getSourceFile() === source) ?? false;
}

export function readSourceFacts(fileName: string, text: string): SourceFacts {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const checker = createChecker(fileName, source);
  const importedProcess = new Set<ts.Symbol>();
  const collectProcessImports = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && PROCESS_MODULES.has(literalText(node.moduleSpecifier) ?? '')) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      for (const binding of [clause?.name, bindings && ts.isNamespaceImport(bindings) ? bindings.name : undefined]) {
        const symbol = binding ? checker.getSymbolAtLocation(binding) : undefined;
        if (symbol) importedProcess.add(symbol);
      }
    }
    ts.forEachChild(node, collectProcessImports);
  };
  collectProcessImports(source);
  const isGlobalReceiver = (node: ts.Expression, name: string): boolean => ts.isIdentifier(node) && node.text === name && !isLocallyBound(checker, source, node);
  const isProcessReceiver = (node: ts.Expression): boolean => {
    if (!ts.isIdentifier(node)) return false;
    const symbol = checker.getSymbolAtLocation(node);
    return isGlobalReceiver(node, 'process') || (symbol !== undefined && importedProcess.has(symbol));
  };
  const references: ModuleReference[] = [];
  const globals: { name: string; line: number }[] = [];
  const environmentReads: { name: string | undefined; line: number }[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      references.push({ specifier: literalText(node.moduleSpecifier), line: lineOf(source, node) });
      const clause = node.importClause;
      if (clause && PROCESS_MODULES.has(literalText(node.moduleSpecifier) ?? '')) {
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamedImports(bindings) && bindings.elements.some((element) => (element.propertyName ?? element.name).text === 'env')) environmentReads.push({ name: undefined, line: lineOf(source, node) });
      }
    }
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) references.push({ specifier: literalText(node.moduleSpecifier), line: lineOf(source, node) });
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) references.push({ specifier: literalText(node.moduleReference.expression), line: lineOf(source, node) });
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) references.push({ specifier: literalText(node.argument.literal), line: lineOf(source, node) });
    else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      if (isDynamicImport || isRequire) references.push({ specifier: literalText(node.arguments[0]), line: lineOf(source, node) });
    }

    if (ts.isIdentifier(node) && TRACKED_GLOBALS.has(node.text) && !isLocallyBound(checker, source, node) && !isPropertyName(node)) globals.push({ name: node.text, line: lineOf(source, node) });
    if (ts.isPropertyAccessExpression(node) && isGlobalReceiver(node.expression, 'globalThis') && TRACKED_GLOBALS.has(node.name.text)) globals.push({ name: node.name.text, line: lineOf(source, node) });

    if (ts.isElementAccessExpression(node) && isGlobalReceiver(node.expression, 'globalThis')) {
      const key = literalText(node.argumentExpression);
      if (key !== undefined && TRACKED_GLOBALS.has(key)) globals.push({ name: key, line: lineOf(source, node) });
    }

    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && isProcessReceiver(node.expression) && accessesEnv(node)) {
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.expression === node) environmentReads.push({ name: parent.name.text, line: lineOf(source, node) });
      else if (ts.isElementAccessExpression(parent) && parent.expression === node) environmentReads.push({ name: literalText(parent.argumentExpression), line: lineOf(source, node) });
      else environmentReads.push({ name: undefined, line: lineOf(source, node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { references, globals, environmentReads };
}
