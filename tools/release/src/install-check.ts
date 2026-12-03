import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { isExactVersion } from '../../licence-check/src/pins.ts';
import { chainsTo, closureEdges, graphDifferences } from './graph.ts';
import { sha256Of } from './tarball.ts';

export const KIT_SCOPE = '@neburyx-kit/';
const PRODUCT_SCOPE = '@neburyx/';
const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const;
const EXIT_FAILED = 1;

export interface InstallArtifact {
  readonly tarball: string;
  readonly sha256: string;
}

export interface InstallContext {
  readonly workspace: string;
  readonly tarballs: string;
}

export interface InstallOptions {
  readonly artifacts: readonly InstallArtifact[];
  readonly kitLockfile?: string;
  readonly suite?: readonly string[];
  readonly probeFile?: string;
  readonly registry?: string;
  readonly offline?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly scratchRoot?: string;
  readonly afterInstall?: (context: InstallContext) => void;
}

export interface InstallResult {
  readonly exitCode: number;
  readonly lines: string[];
}

class Failure extends Error {}

interface Declared {
  readonly artifact: InstallArtifact;
  readonly file: string;
  readonly name: string;
  readonly version: string;
  readonly fields: Record<string, Record<string, string>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseVersion(version: string): [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function satisfies(version: string, range: string): boolean {
  const have = parseVersion(version);
  if (have === undefined) return false;
  if (range === '*' || range === 'x') return true;
  const operator = range.startsWith('^') || range.startsWith('~') ? range[0] : '';
  const want = parseVersion(operator === '' ? range : range.slice(1));
  if (want === undefined) return false;
  const [major, minor, patch] = have;
  const [wantMajor, wantMinor, wantPatch] = want;
  const atLeast = major > wantMajor || (major === wantMajor && (minor > wantMinor || (minor === wantMinor && patch >= wantPatch)));
  if (operator === '') return major === wantMajor && minor === wantMinor && patch === wantPatch;
  if (!atLeast) return false;
  if (operator === '~') return major === wantMajor && minor === wantMinor;
  if (wantMajor > 0) return major === wantMajor;
  if (wantMinor > 0) return major === 0 && minor === wantMinor;
  return major === 0 && minor === 0 && patch === wantPatch;
}

function readManifest(file: string): Record<string, unknown> {
  const result = spawnSync('tar', ['-xOzf', file, 'package/package.json'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Failure(`${basename(file)} has no readable package.json`);
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (isRecord(parsed)) return parsed;
  } catch {
    // reported below, by file name only
  }
  throw new Failure(`${basename(file)} has a package.json that is not a JSON object`);
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, entry]) => (typeof entry === 'string' ? [[name, entry]] : [])));
}

function declare(artifact: InstallArtifact, file: string): Declared {
  const manifest = readManifest(file);
  const name = manifest.name;
  const version = manifest.version;
  if (typeof name !== 'string' || typeof version !== 'string') throw new Failure(`${basename(file)} names no package or version`);
  return { artifact, file, name, version, fields: Object.fromEntries(DEPENDENCY_FIELDS.map((field) => [field, stringMap(manifest[field])])) };
}

interface Plan {
  readonly dependencies: Record<string, string>;
  readonly overrides: Record<string, string>;
  readonly roots: string[];
}

function splitIdentity(identity: string): { name: string; version: string } {
  const at = identity.lastIndexOf('@');
  return { name: identity.slice(0, at), version: identity.slice(at + 1) };
}

function plan(declared: readonly Declared[], kitLock: string | undefined, suite: readonly string[]): Plan {
  const byName = new Map(declared.map((entry) => [entry.name, entry]));
  const dependencies: Record<string, string> = {};
  const overrides: Record<string, string> = {};
  const roots: string[] = [];
  const target = (entry: Declared): string => `file:./tarballs/${basename(entry.file)}`;
  for (const entry of declared) {
    dependencies[entry.name] = target(entry);
    overrides[entry.name] = target(entry);
  }
  for (const entry of declared) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dependency, range] of Object.entries(entry.fields[field] ?? {})) {
        if (dependency.startsWith(PRODUCT_SCOPE) || range.startsWith(`npm:${PRODUCT_SCOPE}`)) throw new Failure(`${entry.name} > ${dependency} reaches a product package`);
        const alias = /^npm:(@neburyx-kit\/[^@]+)@(.+)$/.exec(range);
        const kitName = alias?.[1] ?? (dependency.startsWith(KIT_SCOPE) ? dependency : undefined);
        if (kitName !== undefined) {
          const sibling = byName.get(kitName);
          if (sibling === undefined) throw new Failure(`${entry.name} needs ${kitName}, which is not among the given tarballs`);
          if (!satisfies(sibling.version, alias?.[2] ?? range)) throw new Failure(`${entry.name} needs ${kitName} ${alias?.[2] ?? range} and the given tarball is another version`);
          if (alias !== null) overrides[`${entry.name}>${dependency}`] = target(sibling);
          continue;
        }
        const isOptionalPeer = field === 'peerDependencies';
        if (!isExactVersion(range)) throw new Failure(`${entry.name} declares a range for ${dependency} that is not an exact pin`);
        if (isOptionalPeer) {
          if (suite.includes(entry.name)) {
            dependencies[dependency] = range;
            roots.push(`${dependency}@${range}`);
          }
          continue;
        }
        roots.push(`${dependency}@${range}`);
      }
    }
  }
  if (kitLock !== undefined) {
    for (const edge of closureEdges(kitLock, roots)) {
      const [parent, child] = edge.split('>');
      if (parent === undefined || child === undefined) continue;
      const { name: parentName, version: parentVersion } = splitIdentity(parent);
      const { name: childName, version: childVersion } = splitIdentity(child);
      overrides[`${parentName}@${parentVersion}>${childName}`] = childVersion;
    }
  }
  return { dependencies, overrides, roots };
}

function checkKitEntries(lockfile: string, declared: readonly Declared[]): void {
  const found = new Map<string, { integrity: string; tarball: string }>();
  for (const match of lockfile.matchAll(/^ {2}'?(@neburyx-kit\/[^'\n]+?)'?:\n\s+resolution: \{([^}]*)\}/gm)) {
    const fields = match[2] ?? '';
    found.set(match[1] ?? '', { integrity: /integrity: ([^,}\s]+)/.exec(fields)?.[1] ?? '', tarball: /tarball: ([^,}\s]+)/.exec(fields)?.[1] ?? '' });
  }
  const expected = new Map(declared.map((entry) => [`${entry.name}@file:tarballs/${basename(entry.file)}`, entry]));
  for (const key of found.keys()) if (!expected.has(key)) throw new Failure(`the lockfile resolves ${key.slice(0, key.lastIndexOf('@'))} to something other than a given tarball`);
  for (const [key, entry] of expected) {
    const resolved = found.get(key);
    const integrity = `sha512-${createHash('sha512').update(readFileSync(entry.file)).digest('base64')}`;
    if (resolved === undefined) throw new Failure(`the lockfile does not hold ${entry.name} from its given tarball`);
    if (resolved.tarball !== `file:tarballs/${basename(entry.file)}` || resolved.integrity !== integrity) throw new Failure(`the lockfile entry of ${entry.name} is not the verified tarball`);
  }
}

function productFolders(workspace: string): string[] {
  const modules = join(workspace, 'node_modules');
  const direct = existsSync(join(modules, '@neburyx')) ? ['@neburyx'] : [];
  const store = existsSync(join(modules, '.pnpm')) ? readdirSync(join(modules, '.pnpm')).filter((name) => name.startsWith('@neburyx+')) : [];
  return [...direct, ...store];
}

function run(command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): { status: number; tail: string } {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8', env });
  const tail = `${result.stdout}${result.stderr}`.trim().split('\n').slice(-12).join(' | ');
  return { status: result.error === undefined ? (result.status ?? 1) : 1, tail };
}

function verifyDigests(declared: readonly Declared[]): void {
  for (const entry of declared) if (sha256Of(entry.file) !== entry.artifact.sha256) throw new Failure(`${basename(entry.file)} no longer has the verified SHA-256`);
}

function install(options: InstallOptions, scratch: string, lines: string[]): void {
  const env = { ...process.env, ...options.env, CI: 'true' };
  const workspace = join(scratch, 'workspace');
  const tarballs = join(workspace, 'tarballs');
  mkdirSync(tarballs, { recursive: true });
  const declared: Declared[] = [];
  for (const artifact of options.artifacts) {
    if (sha256Of(artifact.tarball) !== artifact.sha256) throw new Failure(`${basename(artifact.tarball)} does not have the SHA-256 it was given`);
    const copy = join(tarballs, basename(artifact.tarball));
    copyFileSync(artifact.tarball, copy);
    declared.push(declare(artifact, copy));
  }
  if (new Set(declared.map((entry) => entry.name)).size !== declared.length) throw new Failure('two given tarballs name the same package');
  const kitLock = options.kitLockfile === undefined ? undefined : readFileSync(options.kitLockfile, 'utf8');
  const planned = plan(declared, kitLock, options.suite ?? []);
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ name: 'empty-workspace', private: true, type: 'module', dependencies: planned.dependencies }));
  writeFileSync(join(workspace, 'pnpm-workspace.yaml'), `overrides:\n${Object.entries(planned.overrides).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}\n`).join('')}`);
  if (options.registry !== undefined) writeFileSync(join(workspace, '.npmrc'), `registry=${options.registry}\n`);
  lines.push('third-party packages come from the configured registry or the local package store; kit packages come only from the given tarballs');
  const installed = run('pnpm', ['install', '--ignore-scripts', ...(options.offline === true ? ['--offline'] : [])], workspace, env);
  if (installed.status !== 0) throw new Failure(`the install failed: ${installed.tail}`);
  options.afterInstall?.({ workspace, tarballs });
  verifyDigests(declared);
  const lockfile = readFileSync(join(workspace, 'pnpm-lock.yaml'), 'utf8');
  checkKitEntries(lockfile, declared);
  const product = chainsTo(lockfile, PRODUCT_SCOPE);
  if (product.length > 0 || productFolders(workspace).length > 0) throw new Failure(`a product package is installed (${product[0] ?? 'in node_modules'})`);
  if (kitLock !== undefined) {
    const differences = graphDifferences(kitLock, lockfile, planned.roots);
    if (differences.length > 0) throw new Failure(`the installed third-party graph differs from the kit lockfile: ${differences.slice(0, 3).join(', ')}`);
  }
  const probe = options.probeFile === undefined ? declared.map((entry) => `await import(${JSON.stringify(entry.name)});`).join('\n') : readFileSync(options.probeFile, 'utf8');
  writeFileSync(join(workspace, 'probe.mjs'), `${probe}\n`);
  const probed = run(process.execPath, ['probe.mjs'], workspace, env);
  if (probed.status !== 0) throw new Failure(`the import probe failed: ${probed.tail}`);
  for (const name of options.suite ?? []) {
    const suite = run(process.execPath, [join('node_modules', name, 'dist', 'testing', 'run.js')], workspace, env);
    if (suite.status !== 0) throw new Failure(`the contract suite of ${name} failed: ${suite.tail}`);
    lines.push(`contract suite of ${name}: no problems`);
  }
  verifyDigests(declared);
  for (const entry of declared) lines.push(`sha256 ${entry.artifact.sha256} ${entry.name}`);
}

export function checkEmptyWorkspaceInstall(options: InstallOptions): InstallResult {
  const lines: string[] = [];
  const scratch = mkdtempSync(join(options.scratchRoot ?? tmpdir(), 'kit-install-'));
  try {
    install(options, scratch, lines);
    return { exitCode: 0, lines };
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    return { exitCode: EXIT_FAILED, lines: [...lines, `install check: ${error.message}`] };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
