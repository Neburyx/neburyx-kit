import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createContainedHost } from './contained-host.ts';
import { isInside, isOutside, realTarget } from './paths.ts';
import { readSourceFacts } from './imports.ts';
import {
  CREDENTIAL_NAME,
  FILE_AND_PROCESS_MODULES,
  NETWORK_MODULES,
  PACKAGE_SCOPE,
  PRODUCT_SCOPE,
  NODE_PREFIX_ONLY_FILE_MODULES,
  PROVIDER_PACKAGE_NAME,
  SDK_MODULES,
  SOURCE_EXTENSIONS,
  isProductImport,
  isTestSupportPath,
  matchesModule,
  matchesNodePrefixOnly,
  type PackageKind,
} from './rules.ts';

export interface Violation {
  readonly file: string;
  readonly message: string;
}

export interface BoundaryOptions {
  readonly packageDir: string;
  readonly kind: PackageKind;
  readonly repoRoot?: string;
}

const NO_INPUTS_ERROR = 18003;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

function sourceEntries(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? sourceEntries(path) : [path];
  });
}

function productionFiles(srcFolder: string): string[] {
  return sourceEntries(srcFolder).filter((path) => {
    const inside = relative(srcFolder, path);
    return SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension)) && !isTestSupportPath(inside);
  });
}

function readJson(path: string, repoRoot: string): Record<string, unknown> | undefined {
  if (!existsSync(path)) return undefined;
  if (isOutside(relative(realTarget(repoRoot), realTarget(path)))) throw new Error(`${relative(repoRoot, path)} resolves outside the repo through a symbolic link`);
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? Object.fromEntries(Object.entries(parsed)) : undefined;
}

function packageMetadataViolations(packageDir: string, kind: PackageKind, repoRoot: string): Violation[] {
  const violations: Violation[] = [];
  const manifestPath = join(packageDir, 'package.json');
  const manifest = readJson(manifestPath, repoRoot);
  if (!manifest) return [{ file: manifestPath, message: 'package.json is missing' }];
  const name = typeof manifest.name === 'string' ? manifest.name : '';
  if (!name.startsWith(PACKAGE_SCOPE)) violations.push({ file: manifestPath, message: `package name "${name}" does not start with ${PACKAGE_SCOPE}` });
  if (kind === 'provider' && name !== PROVIDER_PACKAGE_NAME) violations.push({ file: manifestPath, message: `only ${PROVIDER_PACKAGE_NAME} may be declared a provider package` });
  for (const field of DEPENDENCY_FIELDS) {
    const entries = manifest[field];
    if (typeof entries !== 'object' || entries === null) continue;
    for (const [dependency, range] of Object.entries(entries)) {
      const target = typeof range === 'string' ? range : '';
      if (dependency.startsWith(PRODUCT_SCOPE) || target.includes(PRODUCT_SCOPE)) violations.push({ file: manifestPath, message: `${field} lists the product package ${dependency}${target.includes(PRODUCT_SCOPE) ? ` (as ${target})` : ''}` });
    }
  }
  violations.push(...localTargetViolations(manifest, packageDir, manifestPath, repoRoot));
  return violations;
}

const LOCAL_SPEC = /^(file:|link:|portal:|\.{1,2}\/|\/)/;

function stringValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringValues);
  return [];
}

// Linked dependencies and the package's own import and export mappings must stay inside the repo.
function localTargetViolations(manifest: Record<string, unknown>, packageDir: string, manifestPath: string, repoRoot: string): Violation[] {
  const targets: string[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    const entries = manifest[field];
    if (typeof entries === 'object' && entries !== null) for (const range of Object.values(entries)) if (typeof range === 'string' && LOCAL_SPEC.test(range)) targets.push(range.replace(/^(file|link|portal):/, ''));
  }
  for (const field of ['imports', 'exports']) for (const value of stringValues(manifest[field])) if (value.startsWith('.') || value.startsWith('/')) targets.push(value);
  return targets
    .filter((target) => !isInside(repoRoot, resolve(packageDir, target)))
    .map((target) => ({ file: manifestPath, message: `package.json names a local target outside the repo: ${target}` }));
}

interface BuildInspection {
  readonly violations: Violation[];
  // First-party source files the build reaches (physical targets inside the repo, never third-party or test support).
  readonly inputs: string[];
}

type Host = ReturnType<typeof createContainedHost>;

interface InputClass {
  readonly firstParty: boolean;
  readonly testSupport: boolean;
  readonly logical: string;
}

// Classified by the physical target: a workspace link kept under node_modules is first party, and a link that hides a
// testing folder is still test support.
function classifyInput(file: string, repoRoot: string): InputClass {
  const logical = relative(repoRoot, file).split(sep).join('/');
  const physical = relative(realTarget(repoRoot), realTarget(file)).split(sep).join('/');
  const firstParty = !isOutside(physical) && !/(^|\/)node_modules\//.test(physical);
  return { firstParty, testSupport: firstParty && (isTestSupportPath(physical) || (!isOutside(logical) && isTestSupportPath(logical))), logical };
}

// The effective compiler options, after `extends`, are what the compiler resolves with, so explicit local targets are read
// from them. A target that does not exist is probed silently by the compiler, so these are validated directly.
function explicitTargets(parsed: ts.ParsedCommandLine, packageDir: string): string[] {
  const { baseUrl, paths, typeRoots, rootDirs, rootDir, outDir, declarationDir, tsBuildInfoFile } = parsed.options;
  const pathsBase: unknown = Reflect.get(parsed.options, 'pathsBasePath');
  const base = baseUrl ?? (typeof pathsBase === 'string' ? pathsBase : packageDir);
  const mapped = Object.values(paths ?? {}).flatMap((values) => values.map((value) => resolve(base, value.split('*')[0] ?? value)));
  const single = [baseUrl, rootDir, outDir, declarationDir, tsBuildInfoFile].filter((value): value is string => typeof value === 'string');
  return [...parsed.fileNames.map((file) => resolve(file)), ...mapped, ...single, ...(typeRoots ?? []), ...(rootDirs ?? [])];
}

function inspectConfiguration(configPath: string, configuration: Record<string, unknown>, packageDir: string, repoRoot: string, host: Host, visited: Set<string>, result: { violations: Violation[]; inputs: Set<string> }): void {
  if (visited.has(configPath)) return;
  visited.add(configPath);
  const configFolder = dirname(configPath);
  const parsed = ts.parseJsonConfigFileContent(configuration, host.parseHost, configFolder, undefined, configPath);
  const where = relative(repoRoot, configPath).split(sep).join('/');
  const report = (message: string): void => void result.violations.push({ file: where, message });
  for (const error of parsed.errors) if (error.code !== NO_INPUTS_ERROR) report(`the build configuration is invalid: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`);

  const roots = new Set(parsed.fileNames.map((file) => resolve(file)));
  for (const target of explicitTargets(parsed, packageDir)) if (!isInside(repoRoot, target)) report(`the build configuration names a target outside the repo: ${relative(repoRoot, target)}`);
  for (const root of roots) {
    if (!isInside(repoRoot, root)) continue;
    const found = classifyInput(root, repoRoot);
    const shown = isOutside(relative(packageDir, root)) ? found.logical : relative(packageDir, root).split(sep).join('/');
    if (found.testSupport) report(`the build includes the test support file ${shown}`);
  }

  const options: ts.CompilerOptions = { ...parsed.options, noEmit: true, noLib: true };
  const program = ts.createProgram({ rootNames: parsed.fileNames, options, host: host.createCompilerHost(options) });
  for (const source of program.getSourceFiles()) {
    const file = resolve(source.fileName);
    if (!isInside(repoRoot, file)) continue;
    const found = classifyInput(file, repoRoot);
    if (!found.firstParty) continue;
    if (found.testSupport) {
      if (!roots.has(file)) report(`the build reaches the test support file ${found.logical} through an import`);
    } else if (SOURCE_EXTENSIONS.some((extension) => file.endsWith(extension))) result.inputs.add(file);
  }

  for (const reference of parsed.projectReferences ?? []) {
    const referenced = resolve(ts.resolveProjectReferencePath(reference));
    if (!isInside(repoRoot, referenced)) {
      report(`the build references a project outside the repo: ${relative(repoRoot, referenced)}`);
      continue;
    }
    const text = host.parseHost.readFile(referenced);
    const json = text === undefined ? undefined : ts.parseConfigFileTextToJson(referenced, text);
    if (!json || json.error || typeof json.config !== 'object' || json.config === null) report(`the referenced project configuration cannot be read: ${relative(repoRoot, referenced)}`);
    else inspectConfiguration(referenced, Object.fromEntries(Object.entries(json.config)), packageDir, repoRoot, host, visited, result);
  }
}

function buildInspection(packageDir: string, repoRoot: string): BuildInspection {
  const path = join(packageDir, 'tsconfig.build.json');
  const configuration = readJson(path, repoRoot);
  if (!configuration) return { violations: [{ file: path, message: 'tsconfig.build.json is missing, so test support cannot be excluded from the build' }], inputs: [] };
  const host = createContainedHost(repoRoot);
  const result = { violations: [] as Violation[], inputs: new Set<string>() };
  inspectConfiguration(path, configuration, packageDir, repoRoot, host, new Set(), result);
  for (const file of host.blocked) result.violations.push({ file: relative(repoRoot, path), message: `the build reaches a file outside the repo: ${relative(repoRoot, file)}` });
  const seen = new Set<string>();
  const violations = result.violations.filter((entry) => !seen.has(`${entry.file}|${entry.message}`) && seen.add(`${entry.file}|${entry.message}`));
  return { violations, inputs: [...result.inputs] };
}

/** Files that may hold one dynamic `import()` of a specifier that is not a string literal: a worker script that loads the one module its host names. Everything else about the file is still checked. */
const COMPUTED_IMPORT_EXEMPT_FILES: readonly string[] = ['packages/grounded-answers/src/check-worker.ts', 'packages/graph-analysis/src/analysis-worker.ts'];

/** Files that may read and delete the process environment by a computed name: the framework guard, which removes the tracing variables. A read of a credential name in them is still reported. */
const COMPUTED_ENVIRONMENT_EXEMPT_FILES: readonly string[] = ['packages/agent-kit/src/framework-guard.ts'];

function fileViolations(file: string, kind: PackageKind, repoRoot: string): Violation[] {
  const violations: Violation[] = [];
  if (lstatSync(file).isSymbolicLink() && isOutside(relative(realTarget(repoRoot), realTarget(file)))) {
    return [{ file: relative(repoRoot, file), message: 'the source file is a symbolic link that resolves outside the repo' }];
  }
  const facts = readSourceFacts(file, readFileSync(file, 'utf8'));
  const where = (line: number): string => `${relative(repoRoot, file)}:${line}`;
  const report = (line: number, message: string): void => void violations.push({ file: where(line), message });

  const exempt = COMPUTED_IMPORT_EXEMPT_FILES.includes(relative(realTarget(repoRoot), realTarget(file)).split(sep).join('/'));
  let exemptionUsed = false;
  for (const reference of facts.references) {
    const { specifier, line } = reference;
    if (specifier === undefined) {
      if (exempt && !exemptionUsed && reference.via === 'dynamic-import') {
        exemptionUsed = true;
        continue;
      }
      report(line, 'a module reference that is not a string literal cannot be checked');
      continue;
    }
    if (isProductImport(specifier)) report(line, `imports the product package ${specifier}`);
    const isPath = specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:');
    if (isPath) {
      const target = realTarget(specifier.startsWith('file:') ? fileURLToPath(specifier) : resolve(dirname(file), specifier));
      const inside = relative(realTarget(repoRoot), target);
      if (isOutside(inside)) report(line, `imports ${specifier}, which resolves outside the repo`);
      else if (isTestSupportPath(inside)) report(line, `production code imports test support ${specifier}`);
    }
    const isNetwork = matchesModule(specifier, NETWORK_MODULES) || matchesModule(specifier, SDK_MODULES);
    const isFileOrProcess = matchesModule(specifier, FILE_AND_PROCESS_MODULES) || matchesNodePrefixOnly(specifier, NODE_PREFIX_ONLY_FILE_MODULES);
    if (kind === 'core' && (isNetwork || isFileOrProcess)) report(line, `a core package imports ${specifier}`);
    if (kind === 'core' && matchesModule(specifier, [PROVIDER_PACKAGE_NAME])) report(line, `a core package imports the transport provider ${specifier}`);
    if (kind === 'provider' && isFileOrProcess) report(line, `a provider package imports ${specifier}`);
  }

  if (kind === 'core') for (const found of facts.globals) report(found.line, `a core package uses the global ${found.name}`);
  const environmentExempt = COMPUTED_ENVIRONMENT_EXEMPT_FILES.includes(relative(realTarget(repoRoot), realTarget(file)).split(sep).join('/'));
  for (const read of facts.environmentReads) {
    if (kind === 'provider') report(read.line, 'a provider package reads process.env');
    else if ((read.name === undefined && !environmentExempt) || (read.name !== undefined && CREDENTIAL_NAME.test(read.name))) report(read.line, 'a core package reads process.env with a computed key or a credential name');
  }
  return violations;
}

function guarded(check: () => Violation[], file: string): Violation[] {
  try {
    return check();
  } catch (error) {
    return [{ file, message: error instanceof Error ? error.message : String(error) }];
  }
}

function containmentViolations(packageDir: string, repoRoot: string): Violation[] {
  const root = realTarget(repoRoot);
  return [packageDir, join(packageDir, 'src')]
    .filter((folder) => existsSync(folder) && isOutside(relative(root, realTarget(folder))))
    .map((folder) => ({ file: relative(repoRoot, folder), message: 'the folder is, or is reached through, a symbolic link that resolves outside the repo' }));
}

export function checkPackageBoundary(options: BoundaryOptions): Violation[] {
  const repoRoot = options.repoRoot ?? resolve(options.packageDir, '..', '..');
  const escapes = containmentViolations(options.packageDir, repoRoot);
  if (escapes.length > 0) return escapes;
  const inspection = guardedInspection(options.packageDir, repoRoot);
  const seen = new Set<string>();
  const files = [...productionFiles(join(options.packageDir, 'src')), ...inspection.inputs].filter((file) => {
    const physical = realTarget(file);
    return !seen.has(physical) && seen.add(physical);
  });
  return [
    ...guarded(() => packageMetadataViolations(options.packageDir, options.kind, repoRoot), options.packageDir),
    ...inspection.violations,
    ...files.flatMap((file) => guarded(() => fileViolations(file, options.kind, repoRoot), file)),
  ];
}

function guardedInspection(packageDir: string, repoRoot: string): BuildInspection {
  try {
    return buildInspection(packageDir, repoRoot);
  } catch (error) {
    return { violations: [{ file: packageDir, message: error instanceof Error ? error.message : String(error) }], inputs: [] };
  }
}

// The checkout root is derived from the package folder (packages/<name>); only checkPackageBoundary accepts an injected root, for fixtures.
export function assertPackageBoundary(options: Omit<BoundaryOptions, 'repoRoot'>): void {
  const violations = checkPackageBoundary({ packageDir: options.packageDir, kind: options.kind });
  if (violations.length > 0) throw new Error(`package boundary violated:\n${violations.map((entry) => `${entry.file}: ${entry.message}`).join('\n')}`);
}
