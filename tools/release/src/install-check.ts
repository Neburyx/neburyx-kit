import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isExactVersion } from '../../licence-check/src/pins.ts';
import { PackError } from './errors.ts';
import { chainsTo, closureEdges, forgivenEdges, graphDifferences } from './graph.ts';
import { MAX_TARBALL_BYTES, sha256Of } from './tarball.ts';

export const KIT_SCOPE = '@neburyx-kit/';
const PRODUCT_SCOPE = '@neburyx/';
const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const;
const EXIT_FAILED = 1;
const KIT_NAME = /^@neburyx-kit\/[a-z0-9][a-z0-9._-]*$/;
const EXIT_COULD_NOT_RUN = 2;

export interface InstallArtifact {
  readonly name: string;
  readonly version: string;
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
  /** Also install the optional peers of every given artifact, not only of the packages named in `suite`. */
  readonly withOptionalPeers?: boolean;
  readonly probeFile?: string;
  readonly unverifiedThirdParty?: boolean;
  readonly registry?: string;
  readonly preferOffline?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly scratchRoot?: string;
  readonly afterInstall?: (context: InstallContext) => void;
}

export interface InstallResult {
  readonly exitCode: number;
  readonly lines: string[];
}

const MAX_TEXT_BYTES = 8_388_608;
const SUPPORTED_RANGE = /^(?:\*|x|[\^~]?\d+\.\d+\.\d+|\d+\.\d+\.\d+-[0-9A-Za-z.-]+)$/;

class Failure extends Error {}

function readText(path: string, limit: number = MAX_TEXT_BYTES): string {
  if (statSync(path).size > limit) throw new Failure('an input file is larger than the limit');
  return readFileSync(path, 'utf8');
}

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

export function isSupportedRange(range: string): boolean {
  return SUPPORTED_RANGE.test(range);
}

export function satisfies(version: string, range: string): boolean {
  if (!isSupportedRange(range)) return false;
  if (/^\d+\.\d+\.\d+-/.test(range) || /-/.test(version)) return version === range;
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

function stagedName(file: string): string {
  return file.slice(file.lastIndexOf('/') + 1);
}

function readManifest(file: string): Record<string, unknown> {
  const result = spawnSync('tar', ['-xOzf', file, 'package/package.json'], { encoding: 'utf8', maxBuffer: 1_048_576 });
  if (result.status !== 0) throw new Failure(`${stagedName(file)} has no readable package.json`);
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (isRecord(parsed)) return parsed;
  } catch {
    // reported below, by file name only
  }
  throw new Failure(`${stagedName(file)} has a package.json that is not a JSON object`);
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, entry]) => (typeof entry === 'string' ? [[name, entry]] : [])));
}

function declare(artifact: InstallArtifact, file: string): Declared {
  const manifest = readManifest(file);
  const name = manifest.name;
  const version = manifest.version;
  if (typeof name !== 'string' || typeof version !== 'string') throw new Failure(`${stagedName(file)} names no package or version`);
  if (name !== artifact.name || version !== artifact.version) throw new Failure(`${stagedName(file)} is not the expected ${artifact.name} ${artifact.version}`);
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

function plan(declared: readonly Declared[], kitLock: string | undefined, suite: readonly string[], unverifiedThirdParty: boolean, withOptionalPeers: boolean): Plan {
  const byName = new Map(declared.map((entry) => [entry.name, entry]));
  const dependencies: Record<string, string> = {};
  const overrides: Record<string, string> = {};
  const roots: string[] = [];
  const target = (entry: Declared): string => `file:./tarballs/${stagedName(entry.file)}`;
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
          const wanted = alias?.[2] ?? range;
          if (!isSupportedRange(wanted)) throw new Failure(`${entry.name} needs ${kitName} with a range form that is not supported (use an exact version, ^, ~ or *)`);
          if (!satisfies(sibling.version, wanted)) throw new Failure(`${entry.name} needs ${kitName} ${wanted} and the given tarball is another version`);
          if (alias !== null) overrides[`${entry.name}>${dependency}`] = target(sibling);
          continue;
        }
        const isOptionalPeer = field === 'peerDependencies';
        if (!isExactVersion(range)) throw new Failure(`${entry.name} declares a range for ${dependency} that is not an exact pin`);
        if (isOptionalPeer) {
          if (withOptionalPeers || suite.includes(entry.name)) {
            dependencies[dependency] = range;
            roots.push(`${dependency}@${range}`);
          }
          continue;
        }
        roots.push(`${dependency}@${range}`);
      }
    }
  }
  if (roots.length > 0 && kitLock === undefined && !unverifiedThirdParty) throw new Failure('a kit lockfile is required to verify the third-party packages the given tarballs depend on');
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
  const expected = new Map(declared.map((entry) => [`${entry.name}@file:tarballs/${stagedName(entry.file)}`, entry]));
  for (const key of found.keys()) if (!expected.has(key)) throw new Failure(`the lockfile resolves ${key.slice(0, key.lastIndexOf('@'))} to something other than a given tarball`);
  for (const [key, entry] of expected) {
    const resolved = found.get(key);
    const integrity = `sha512-${createHash('sha512').update(readBounded(entry.file)).digest('base64')}`;
    if (resolved === undefined) throw new Failure(`the lockfile does not hold ${entry.name} from its given tarball`);
    if (resolved.tarball !== `file:tarballs/${stagedName(entry.file)}` || resolved.integrity !== integrity) throw new Failure(`the lockfile entry of ${entry.name} is not the verified tarball`);
  }
}

function readBounded(path: string): Buffer {
  if (statSync(path).size > MAX_TARBALL_BYTES) throw new Failure('a tarball is larger than the limit');
  return readFileSync(path);
}

function pnpmfile(supplied: readonly string[]): string {
  return `const supplied = new Set(${JSON.stringify(supplied)});
const fields = ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies'];
function kitName(name, range) {
  const alias = /^npm:(@[^/]+\\/[^@]+)@/.exec(range);
  return alias === null ? name : alias[1];
}
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (supplied.has(pkg.name)) return pkg;
      for (const field of fields) {
        for (const [name, range] of Object.entries(pkg[field] ?? {})) {
          const target = kitName(name, String(range));
          if (target.startsWith('@neburyx') && !supplied.has(target)) throw new Error('kit-scope dependency ' + target + ' of ' + pkg.name + ' is not a given tarball');
        }
      }
      return pkg;
    },
  },
};
`;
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
  for (const entry of declared) if (sha256Of(entry.file) !== entry.artifact.sha256) throw new Failure(`${stagedName(entry.file)} no longer has the verified SHA-256`);
}

function install(options: InstallOptions, scratch: string, lines: string[]): void {
  const env = { ...process.env, ...options.env, CI: 'true' };
  const workspace = join(scratch, 'workspace');
  const tarballs = join(workspace, 'tarballs');
  mkdirSync(tarballs, { recursive: true });
  const names = options.artifacts.map((artifact) => artifact.name);
  if (new Set(names).size !== names.length) throw new Failure('two given tarballs name the same package');
  for (const name of options.suite ?? []) if (!names.includes(name)) throw new Failure(`the suite package ${name} is not among the given tarballs`);
  const declared: Declared[] = [];
  for (const artifact of options.artifacts) {
    if (!KIT_NAME.test(artifact.name) || !/^[0-9A-Za-z.+-]+$/.test(artifact.version)) throw new Failure(`${artifact.name} ${artifact.version} is not a kit package name and version`);
    const copy = join(tarballs, `${artifact.name.slice(1).replace('/', '-')}-${artifact.version}.tgz`);
    if (statSync(artifact.tarball).size > MAX_TARBALL_BYTES) throw new Failure(`${artifact.name} is larger than the limit`);
    copyFileSync(artifact.tarball, copy);
    if (sha256Of(copy) !== artifact.sha256) throw new Failure(`${artifact.name} does not have the SHA-256 it was given`);
    declared.push(declare(artifact, copy));
  }
  const kitLock = options.kitLockfile === undefined ? undefined : readText(options.kitLockfile);
  const planned = plan(declared, kitLock, options.suite ?? [], options.unverifiedThirdParty === true, options.withOptionalPeers === true);
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ name: 'empty-workspace', private: true, type: 'module', dependencies: planned.dependencies }));
  writeFileSync(join(workspace, 'pnpm-workspace.yaml'), `overrides:\n${Object.entries(planned.overrides).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}\n`).join('')}`);
  if (options.registry !== undefined) writeFileSync(join(workspace, '.npmrc'), `registry=${options.registry}\n`);
  writeFileSync(join(workspace, '.pnpmfile.cjs'), pnpmfile(names));
  lines.push('third-party packages come from the configured registry or the local package store; kit packages come only from the given tarballs');
  const installed = run('pnpm', ['install', '--ignore-scripts', ...(options.preferOffline === true ? ['--prefer-offline'] : [])], workspace, env);
  if (installed.status !== 0) throw new Failure(`the install failed: ${installed.tail}`);
  options.afterInstall?.({ workspace, tarballs });
  verifyDigests(declared);
  const lockfile = readText(join(workspace, 'pnpm-lock.yaml'));
  checkKitEntries(lockfile, declared);
  const product = chainsTo(lockfile, PRODUCT_SCOPE);
  if (product.length > 0 || productFolders(workspace).length > 0) throw new Failure(`a product package is installed (${product[0] ?? 'in node_modules'})`);
  if (kitLock !== undefined) {
    const differences = graphDifferences(kitLock, lockfile, planned.roots);
    if (differences.length > 0) throw new Failure(`the installed third-party graph differs from the kit lockfile: ${differences.slice(0, 3).join(', ')}`);
    const forgiven = forgivenEdges(kitLock, lockfile, planned.roots);
    if (forgiven.length > 0) lines.push(`optional or peer packages the kit lockfile lists and this install does not hold (left out of the graph comparison): ${forgiven.join(', ')}`);
  }
  const probe = options.probeFile === undefined ? declared.map((entry) => `await import(${JSON.stringify(entry.name)});`).join('\n') : readText(options.probeFile);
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
    if (error instanceof Failure || error instanceof PackError) return { exitCode: EXIT_FAILED, lines: [...lines, `install check: ${error.message}`] };
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? ` (${error.code})` : '';
    return { exitCode: EXIT_COULD_NOT_RUN, lines: [...lines, `install check: an unexpected error stopped the check${code}`] };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
