import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PackError } from './errors.ts';
import { sha256Of } from './tarball.ts';

export const SCOPE = '@neburyx-kit/';
const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
const PACKAGE_FILES = ['README.md', 'CHANGELOG.md'] as const;
const REPO_FILES = ['LICENSE', 'NOTICE'] as const;
const KEPT_FIELDS = ['name', 'version', 'description', 'license', 'type', 'dependencies', 'peerDependencies', 'peerDependenciesMeta', 'optionalDependencies', 'engines', 'keywords'] as const;

export interface PackOptions {
  readonly repoRoot: string;
  readonly packageDir: string;
  readonly outDir: string;
  readonly schemasDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly scratchRoot?: string;
}

export interface PackResult {
  readonly tarball: string;
  readonly sha256: string;
  readonly name: string;
  readonly version: string;
}

type Manifest = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readManifest(packageDir: string): Manifest {
  const path = join(packageDir, 'package.json');
  if (!existsSync(path)) throw new PackError('manifest', 'the package has no package.json');
  if (statSync(path).size > 1_048_576) throw new PackError('manifest', 'package.json is larger than the limit');
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new PackError('manifest', 'package.json is not valid JSON');
  }
  if (!isRecord(parsed)) throw new PackError('manifest', 'package.json is not an object');
  return parsed;
}

function stringField(manifest: Manifest, field: string): string {
  const value = manifest[field];
  if (typeof value !== 'string' || value === '') throw new PackError('manifest', `the field ${field} is missing`);
  return value;
}

export function validateManifest(manifest: Manifest): { name: string; version: string } {
  const name = stringField(manifest, 'name');
  const version = stringField(manifest, 'version');
  if (!name.startsWith(SCOPE)) throw new PackError('manifest', `the field name is not under the ${SCOPE} scope`);
  for (const field of DEPENDENCY_FIELDS) {
    const entries = manifest[field];
    if (!isRecord(entries)) continue;
    for (const [dependency, range] of Object.entries(entries)) {
      if (typeof range === 'string' && range.startsWith('workspace:')) throw new PackError('manifest', `the field ${field} has a workspace entry for ${dependency}`);
    }
  }
  return { name, version };
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Turns `workspace:*` on a package under `packages/` of this repository into that sibling's exact version; refuses every other workspace form. The source manifest is not changed. */
export function rewriteSiblings(manifest: Manifest, repoRoot: string): Manifest {
  const rewritten: Manifest = { ...manifest };
  for (const field of DEPENDENCY_FIELDS) {
    const entries = manifest[field];
    if (!isRecord(entries)) continue;
    const next: Record<string, unknown> = {};
    for (const [dependency, range] of Object.entries(entries)) {
      next[dependency] = typeof range === 'string' && range.startsWith('workspace:') ? siblingVersion(repoRoot, field, dependency, range) : range;
    }
    rewritten[field] = next;
  }
  return rewritten;
}

function siblingVersion(repoRoot: string, field: string, dependency: string, range: string): string {
  if (range !== 'workspace:*') throw new PackError('manifest', `the field ${field} has the workspace range ${range} for ${dependency}, which is not workspace:*`);
  if (!dependency.startsWith(SCOPE)) throw new PackError('manifest', `the field ${field} has a workspace entry for ${dependency}, which is not a package of this repository`);
  const folder = dependency.slice(SCOPE.length);
  if (!/^[a-z][a-z0-9-]*$/.test(folder)) throw new PackError('manifest', `the field ${field} has a workspace entry for ${dependency}, which is not under packages/`);
  const path = join(repoRoot, 'packages', folder, 'package.json');
  if (!existsSync(path)) throw new PackError('manifest', `the field ${field} has a workspace entry for ${dependency}, which is not found under packages/`);
  const sibling = readManifest(dirname(path));
  if (sibling.name !== dependency) throw new PackError('manifest', `the workspace entry for ${dependency} points at a package with another name`);
  if (typeof sibling.version !== 'string' || !EXACT_VERSION.test(sibling.version)) throw new PackError('manifest', `the workspace entry for ${dependency} has a sibling with no semantic version`);
  return sibling.version;
}

function builtTarget(subpath: string, source: string): { types: string; import: string } {
  if (!source.startsWith('./src/') || !source.endsWith('.ts')) throw new PackError('manifest', `the export ${subpath} does not point at a ./src/ TypeScript file`);
  const base = `./dist/${source.slice('./src/'.length, -'.ts'.length)}`;
  return { types: `${base}.d.ts`, import: `${base}.js` };
}

export function stageManifest(manifest: Manifest, hasSchemas: boolean): Manifest {
  const staged: Manifest = {};
  for (const field of KEPT_FIELDS) if (manifest[field] !== undefined) staged[field] = manifest[field];
  const sourceExports = isRecord(manifest.exports) ? manifest.exports : { '.': './src/index.ts' };
  const exportsMap: Record<string, { types: string; import: string }> = {};
  for (const [subpath, source] of Object.entries(sourceExports)) {
    if (typeof source !== 'string') throw new PackError('manifest', `the export ${subpath} is not a plain path`);
    exportsMap[subpath] = builtTarget(subpath, source);
  }
  const entry = exportsMap['.'];
  if (entry === undefined) throw new PackError('manifest', 'the package exports no entry point');
  staged.main = entry.import;
  staged.types = entry.types;
  staged.exports = exportsMap;
  const testingPin = isRecord(manifest.devDependencies) ? manifest.devDependencies.ajv : undefined;
  if (exportsMap['./testing'] !== undefined && typeof testingPin === 'string') {
    staged.peerDependencies = { ajv: testingPin };
    staged.peerDependenciesMeta = { ajv: { optional: true } };
  }
  staged.files = ['dist', ...(hasSchemas ? ['schemas'] : []), ...PACKAGE_FILES, ...REPO_FILES];
  return staged;
}

function run(step: string, command: string, args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv): string {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  if (result.error !== undefined || result.status !== 0) throw new PackError(step, `${command} failed: ${(result.stderr || result.stdout || String(result.error)).trim().split('\n').slice(0, 5).join(' | ')}`);
  return result.stdout;
}

function trackedFiles(repoRoot: string, folder: string): string[] {
  const listed = run('copy schemas', 'git', ['ls-files', '-z', '--', folder], repoRoot);
  return listed.split('\0').filter((path) => path !== '');
}

/** Stages the tracked files of a schemas folder at `schemas/` in the tarball, the folder's own prefix removed. */
function copySchemas(repoRoot: string, folder: string, stage: string): void {
  const files = trackedFiles(repoRoot, folder);
  if (!files.some((path) => path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/') && path.endsWith('.schema.json'))) throw new PackError('copy schemas', `git tracks no schema file under ${folder}`);
  for (const file of files) {
    const source = join(repoRoot, file);
    if (!existsSync(source) || !lstatSync(source).isFile()) throw new PackError('copy schemas', `the tracked file ${file} is not in the working tree`);
    const target = join(stage, 'schemas', file.slice(folder.length + 1));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target);
  }
}

const RELATIVE_TS_SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\.ts\2/g;

function rewriteDeclarationSpecifiers(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) rewriteDeclarationSpecifiers(path);
    else if (entry.name.endsWith('.d.ts')) writeFileSync(path, readFileSync(path, 'utf8').replace(RELATIVE_TS_SPECIFIER, '$1$2$3.js$2'));
  }
}

function emit(step: string, config: string, repoRoot: string, packageDir: string, stage: string): void {
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  run(step, process.execPath, [tsc, '-p', config, '--noEmit', 'false', '--declaration', '--rewriteRelativeImportExtensions', '--rootDir', join(packageDir, 'src'), '--outDir', join(stage, 'dist')], repoRoot);
}

function build(repoRoot: string, packageDir: string, stage: string): void {
  const config = join(packageDir, 'tsconfig.build.json');
  if (!existsSync(config)) throw new PackError('build', 'the package has no tsconfig.build.json');
  emit('build', config, repoRoot, packageDir, stage);
  const testingConfig = join(packageDir, 'tsconfig.testing.json');
  if (existsSync(testingConfig)) emit('build testing', testingConfig, repoRoot, packageDir, stage);
  rewriteDeclarationSpecifiers(join(stage, 'dist'));
  if (!existsSync(join(stage, 'dist', 'index.js')) || !existsSync(join(stage, 'dist', 'index.d.ts'))) throw new PackError('build', 'the build wrote no entry point');
}

function copyInputs(repoRoot: string, packageDir: string, stage: string): void {
  for (const [folder, names] of [[packageDir, PACKAGE_FILES], [repoRoot, REPO_FILES]] as const) {
    for (const name of names) {
      if (!existsSync(join(folder, name))) throw new PackError('copy files', `${name} is missing`);
      cpSync(join(folder, name), join(stage, name));
    }
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function requireInside(repoRoot: string, path: string, what: string): void {
  if (!existsSync(path)) throw new PackError('inputs', `${what} does not exist`);
  if (!inside(realpathSync(repoRoot), realpathSync(path))) throw new PackError('inputs', `${what} is not inside the repository`);
}

function requireNoStrayFiles(repoRoot: string, packageDir: string): void {
  const source = relative(realpathSync(repoRoot), realpathSync(packageDir));
  const stray = run('inputs', 'git', ['ls-files', '-z', '--others', '--', `${source}/src`], repoRoot).split('\0').filter((path) => path !== '');
  if (stray.length > 0) throw new PackError('inputs', `the package source holds ${stray.length} file(s) that git does not track, ignored or not`);
}

function requireExportTargets(stage: string, manifest: Manifest): void {
  const exportsMap = manifest.exports;
  if (!isRecord(exportsMap)) throw new PackError('verify', 'the staged manifest has no exports');
  for (const [subpath, target] of Object.entries(exportsMap)) {
    if (!isRecord(target)) throw new PackError('verify', `the export ${subpath} is not a conditions object`);
    for (const file of [target.types, target.import]) {
      if (typeof file !== 'string' || !existsSync(join(stage, file)) || !statSync(join(stage, file)).isFile()) throw new PackError('verify', `the export ${subpath} points at a file that was not built`);
    }
  }
}

function publish(from: string, outDir: string, file: string): string {
  mkdirSync(outDir, { recursive: true });
  const staging = mkdtempSync(join(outDir, '.publish-'));
  try {
    copyFileSync(from, join(staging, file));
    const tarball = join(outDir, file);
    try {
      linkSync(join(staging, file), tarball);
    } catch {
      throw new PackError('output', 'the tarball could not be published without replacing an existing file');
    }
    return tarball;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function packPackage(options: PackOptions): PackResult {
  const repoRoot = resolve(options.repoRoot);
  const packageDir = isAbsolute(options.packageDir) ? options.packageDir : resolve(repoRoot, options.packageDir);
  const outDir = resolve(options.outDir);
  requireInside(repoRoot, packageDir, 'the package folder');
  if (options.schemasDir !== undefined && existsSync(resolve(repoRoot, options.schemasDir))) requireInside(repoRoot, resolve(repoRoot, options.schemasDir), 'the schemas folder');
  if (options.schemasDir !== undefined && isAbsolute(options.schemasDir)) throw new PackError('inputs', 'the schemas folder must be a path inside the repository');
  requireNoStrayFiles(repoRoot, packageDir);
  const manifest = rewriteSiblings(readManifest(packageDir), repoRoot);
  const { name, version } = validateManifest(manifest);
  const ownSchemas = relative(realpathSync(repoRoot), join(realpathSync(packageDir), 'schemas')).split(sep).join('/');
  const schemasDir = options.schemasDir ?? (existsSync(join(packageDir, 'schemas')) ? ownSchemas : undefined);
  const staged = stageManifest(manifest, schemasDir !== undefined);
  if (existsSync(outDir) && readdirSync(outDir).some((file) => file.endsWith('.tgz'))) throw new PackError('output', 'the output folder already holds a tarball');
  const scratch = mkdtempSync(join(options.scratchRoot ?? tmpdir(), 'kit-pack-'));
  try {
    const stage = join(scratch, 'stage');
    mkdirSync(stage);
    build(repoRoot, packageDir, stage);
    if (schemasDir !== undefined) copySchemas(repoRoot, schemasDir, stage);
    copyInputs(repoRoot, packageDir, stage);
    requireExportTargets(stage, staged);
    writeFileSync(join(stage, 'package.json'), `${JSON.stringify(staged, null, 2)}\n`);
    const destination = join(scratch, 'out');
    mkdirSync(destination);
    run('pack', 'pnpm', ['pack', '--pack-destination', destination], stage, options.env);
    const packed = readdirSync(destination).filter((file) => file.endsWith('.tgz'));
    const [file] = packed;
    if (packed.length !== 1 || file === undefined) throw new PackError('pack', `pnpm pack wrote ${packed.length} tarballs`);
    const tarball = publish(join(destination, file), outDir, file);
    return { tarball, sha256: sha256Of(tarball), name, version };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
