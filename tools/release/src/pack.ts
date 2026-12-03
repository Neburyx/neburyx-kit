import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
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
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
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

function copySchemas(repoRoot: string, folder: string, stage: string): void {
  const files = trackedFiles(repoRoot, folder);
  if (!files.some((path) => path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/') && path.endsWith('.schema.json'))) throw new PackError('copy schemas', `git tracks no schema file under ${folder}`);
  for (const file of files) {
    const source = join(repoRoot, file);
    if (!existsSync(source) || !lstatSync(source).isFile()) throw new PackError('copy schemas', `the tracked file ${file} is not in the working tree`);
    const target = join(stage, file);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target);
  }
}

const RELATIVE_TS_SPECIFIER = /(['"])(\.{1,2}\/[^'"]*)\.ts\1/g;

function rewriteDeclarationSpecifiers(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) rewriteDeclarationSpecifiers(path);
    else if (entry.name.endsWith('.d.ts')) writeFileSync(path, readFileSync(path, 'utf8').replace(RELATIVE_TS_SPECIFIER, '$1$2.js$1'));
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

export function packPackage(options: PackOptions): PackResult {
  const repoRoot = resolve(options.repoRoot);
  const packageDir = isAbsolute(options.packageDir) ? options.packageDir : resolve(repoRoot, options.packageDir);
  const outDir = resolve(options.outDir);
  const manifest = readManifest(packageDir);
  const { name, version } = validateManifest(manifest);
  if (existsSync(outDir) && readdirSync(outDir).some((file) => file.endsWith('.tgz'))) throw new PackError('output', 'the output folder already holds a tarball');
  const scratch = mkdtempSync(join(options.scratchRoot ?? tmpdir(), 'kit-pack-'));
  try {
    const stage = join(scratch, 'stage');
    mkdirSync(stage);
    build(repoRoot, packageDir, stage);
    if (options.schemasDir !== undefined) copySchemas(repoRoot, options.schemasDir, stage);
    copyInputs(repoRoot, packageDir, stage);
    writeFileSync(join(stage, 'package.json'), `${JSON.stringify(stageManifest(manifest, options.schemasDir !== undefined), null, 2)}\n`);
    const destination = join(scratch, 'out');
    mkdirSync(destination);
    run('pack', 'pnpm', ['pack', '--pack-destination', destination], stage, options.env);
    const packed = readdirSync(destination).filter((file) => file.endsWith('.tgz'));
    const [file] = packed;
    if (packed.length !== 1 || file === undefined) throw new PackError('pack', `pnpm pack wrote ${packed.length} tarballs`);
    mkdirSync(outDir, { recursive: true });
    const tarball = join(outDir, file);
    renameSync(join(destination, file), tarball);
    return { tarball, sha256: sha256Of(tarball), name, version };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
