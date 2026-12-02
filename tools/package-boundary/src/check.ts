import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createContainedHost } from './contained-host.ts';
import { isInside, realTarget } from './paths.ts';
import { readSourceFacts } from './imports.ts';
import {
  CREDENTIAL_NAME,
  FILE_AND_PROCESS_MODULES,
  NETWORK_MODULES,
  PACKAGE_SCOPE,
  PRODUCT_SCOPE,
  PROVIDER_PACKAGE_NAME,
  SDK_MODULES,
  SOURCE_EXTENSIONS,
  isProductImport,
  isTestSupportPath,
  matchesModule,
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
    return SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension)) && !path.endsWith('.d.ts') && !isTestSupportPath(inside);
  });
}

function readJson(path: string, repoRoot: string): Record<string, unknown> | undefined {
  if (!existsSync(path)) return undefined;
  if (relative(realTarget(repoRoot), realTarget(path)).startsWith('..')) throw new Error(`${relative(repoRoot, path)} resolves outside the repo through a symbolic link`);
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
  return violations;
}

function buildConfigurationViolations(packageDir: string, repoRoot: string): Violation[] {
  const path = join(packageDir, 'tsconfig.build.json');
  const configuration = readJson(path, repoRoot);
  if (!configuration) return [{ file: path, message: 'tsconfig.build.json is missing, so test support cannot be excluded from the build' }];
  const host = createContainedHost(repoRoot);
  const parsed = ts.parseJsonConfigFileContent(configuration, host.parseHost, packageDir, undefined, path);
  const srcFolder = join(packageDir, 'src');
  const problems = parsed.errors.filter((error) => error.code !== NO_INPUTS_ERROR).map((error) => ({ file: path, message: `the build configuration is invalid: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}` }));
  const included = parsed.fileNames
    .map((file) => relative(repoRoot, file).split(sep).join('/'))
    .filter((file) => !file.startsWith('..') && isTestSupportPath(file))
    .map((file) => ({ file: path, message: `the build includes the test support file ${relative(packageDir, join(repoRoot, file)).startsWith('..') ? file : relative(packageDir, join(repoRoot, file)).split(sep).join('/')}` }));
  const reached = buildReachedFiles(parsed, host, repoRoot)
    .filter((file) => !parsed.fileNames.some((root) => resolve(root) === resolve(repoRoot, file)))
    .filter((file) => isTestSupportPath(file))
    .map((file) => ({ file: path, message: `the build reaches the test support file ${file} through an import` }));
  const targets = explicitTargets(configuration, parsed, packageDir)
    .filter((target) => !isInside(repoRoot, target))
    .map((target) => ({ file: path, message: `the build configuration names a target outside the repo: ${relative(repoRoot, target)}` }));
  const escaped = host.blocked.map((file) => ({ file: path, message: `the build reaches a file outside the repo: ${relative(repoRoot, file)}` }));
  return [...problems, ...included, ...reached, ...targets, ...escaped];
}

// Explicit local targets: listed files, the base URL and the path-alias mappings. These are validated directly, because
// the compiler's own probes for a missing or external path are silent by design.
function explicitTargets(configuration: Record<string, unknown>, parsed: ts.ParsedCommandLine, packageDir: string): string[] {
  const options = configuration.compilerOptions;
  const base = typeof options === 'object' && options !== null && typeof Reflect.get(options, 'baseUrl') === 'string' ? resolve(packageDir, String(Reflect.get(options, 'baseUrl'))) : packageDir;
  const paths: unknown = typeof options === 'object' && options !== null ? Reflect.get(options, 'paths') : undefined;
  const mapped =
    typeof paths === 'object' && paths !== null
      ? Object.values(paths).flatMap((value) => (Array.isArray(value) ? value : [])).filter((value): value is string => typeof value === 'string').map((value) => resolve(base, value.split('*')[0] ?? value))
      : [];
  return [...parsed.fileNames.map((file) => resolve(file)), ...mapped, ...(typeof options === 'object' && options !== null && typeof Reflect.get(options, 'baseUrl') === 'string' ? [base] : [])];
}

function fileViolations(file: string, kind: PackageKind, repoRoot: string): Violation[] {
  const violations: Violation[] = [];
  if (lstatSync(file).isSymbolicLink() && relative(realTarget(repoRoot), realTarget(file)).startsWith('..')) {
    return [{ file: relative(repoRoot, file), message: 'the source file is a symbolic link that resolves outside the repo' }];
  }
  const facts = readSourceFacts(file, readFileSync(file, 'utf8'));
  const where = (line: number): string => `${relative(repoRoot, file)}:${line}`;
  const report = (line: number, message: string): void => void violations.push({ file: where(line), message });

  for (const reference of facts.references) {
    const { specifier, line } = reference;
    if (specifier === undefined) {
      report(line, 'a module reference that is not a string literal cannot be checked');
      continue;
    }
    if (isProductImport(specifier)) report(line, `imports the product package ${specifier}`);
    const isPath = specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:');
    if (isPath) {
      const target = realTarget(specifier.startsWith('file:') ? fileURLToPath(specifier) : resolve(dirname(file), specifier));
      const inside = relative(realTarget(repoRoot), target);
      if (inside.startsWith('..')) report(line, `imports ${specifier}, which resolves outside the repo`);
      else if (isTestSupportPath(inside)) report(line, `production code imports test support ${specifier}`);
    }
    const isNetwork = matchesModule(specifier, NETWORK_MODULES) || matchesModule(specifier, SDK_MODULES);
    const isFileOrProcess = matchesModule(specifier, FILE_AND_PROCESS_MODULES);
    if (kind === 'core' && (isNetwork || isFileOrProcess)) report(line, `a core package imports ${specifier}`);
    if (kind === 'provider' && isFileOrProcess) report(line, `a provider package imports ${specifier}`);
  }

  if (kind === 'core') for (const found of facts.globals) report(found.line, `a core package uses the global ${found.name}`);
  for (const read of facts.environmentReads) {
    if (kind === 'provider') report(read.line, 'a provider package reads process.env');
    else if (read.name === undefined || CREDENTIAL_NAME.test(read.name)) report(read.line, 'a core package reads process.env with a computed key or a credential name');
  }
  return violations;
}

function buildReachedFiles(parsed: ts.ParsedCommandLine, host: ReturnType<typeof createContainedHost>, repoRoot: string): string[] {
  const options: ts.CompilerOptions = { ...parsed.options, noEmit: true, noLib: true, types: [] };
  const program = ts.createProgram({ rootNames: parsed.fileNames, options, host: host.createCompilerHost(options) });
  return program
    .getSourceFiles()
    .map((file) => relative(repoRoot, file.fileName).split(sep).join('/'))
    .filter((file) => !file.startsWith('..') && !file.includes('node_modules/'));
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
    .filter((folder) => existsSync(folder) && relative(root, realTarget(folder)).startsWith('..'))
    .map((folder) => ({ file: relative(repoRoot, folder), message: 'the folder is, or is reached through, a symbolic link that resolves outside the repo' }));
}

export function checkPackageBoundary(options: BoundaryOptions): Violation[] {
  const repoRoot = options.repoRoot ?? resolve(options.packageDir, '..', '..');
  const escapes = containmentViolations(options.packageDir, repoRoot);
  if (escapes.length > 0) return escapes;
  const files = productionFiles(join(options.packageDir, 'src'));
  return [
    ...guarded(() => packageMetadataViolations(options.packageDir, options.kind, repoRoot), options.packageDir),
    ...guarded(() => buildConfigurationViolations(options.packageDir, repoRoot), options.packageDir),
    ...files.flatMap((file) => fileViolations(file, options.kind, repoRoot)),
  ];
}

export function assertPackageBoundary(options: BoundaryOptions): void {
  const violations = checkPackageBoundary(options);
  if (violations.length > 0) throw new Error(`package boundary violated:\n${violations.map((entry) => `${entry.file}: ${entry.message}`).join('\n')}`);
}
