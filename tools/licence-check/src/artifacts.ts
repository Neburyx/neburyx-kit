import { spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readInside, resolveInside } from './contained.ts';
import { CheckCouldNotRun } from './errors.ts';
import type { LicenceException } from './exceptions.ts';
import type { ProjectLock } from './lockfile.ts';
import { workspaceFolders } from './pins.ts';
import { isMap, parseYamlSubset } from './yaml-subset.ts';
import type { Violation } from './violation.ts';

const PATCH_EXTENSION = /\.(?:patch|diff)$/;
const PATCH_VERSION_SUFFIX = /^(?:@[^/]*)?\.(?:patch|diff)$/;
const MODIFYING_FIELDS = ['patchedDependencies', 'overrides'];
const MAX_LIST_BYTES = 256 * 1024 * 1024;
export const NATIVE_BINARY = /\.(?:node|so|dylib|dll)$/;

export function exceptedNames(exceptions: readonly LicenceException[]): string[] {
  return [...new Set(exceptions.map((entry) => entry.identity.slice(0, entry.identity.lastIndexOf('@'))))];
}

export function folderNamedAfter(path: string, name: string, lastIsFolder = false): string | undefined {
  const segments = lastIsFolder ? path.split('/') : path.split('/').slice(0, -1);
  const wanted = name.split('/');
  for (let start = 0; start + wanted.length <= segments.length; start += 1) {
    if (wanted.every((part, offset) => segments[start + offset] === part)) return segments.slice(0, start + wanted.length).join('/');
  }
  return undefined;
}

const PARENT = /^@?[^@>\s]+(?:@[<>=~^]*[^<>=\s][^>\s]*)?$/;

function childSelector(selector: string): string {
  let rest = selector;
  for (let index = rest.indexOf('>'); index !== -1; index = rest.indexOf('>', index + 1)) {
    if (PARENT.test(rest.slice(0, index)) && /[@A-Za-z_]/.test(rest.charAt(index + 1))) {
      rest = rest.slice(index + 1);
      index = -1;
    }
  }
  return rest.trim();
}

function selectorNamesPackage(selector: string, name: string): boolean {
  const target = childSelector(selector);
  const withoutRange = target.startsWith('@') ? `@${target.slice(1).split('@')[0] ?? ''}` : (target.split('@')[0] ?? target);
  return withoutRange === name;
}

function listRepoFiles(root: string): string[] {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: MAX_LIST_BYTES });
  if (listed.status !== 0) throw new CheckCouldNotRun('the files of the checkout cannot be listed, so copies of an excepted package cannot be looked for (is this a git checkout?)');
  return listed.stdout.toString('utf8').split('\0').filter((path) => path !== '' && isPresent(root, path));
}

function isPresent(root: string, path: string): boolean {
  const parent = dirname(path);
  try {
    if (parent !== '.' && resolveInside(root, parent) === undefined) return false;
    lstatSync(join(root, path));
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return false;
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function manifestProblems(root: string, folder: string, names: readonly string[]): Violation[] {
  const path = folder === '.' ? 'package.json' : `${folder}/package.json`;
  const text = readInside(root, path);
  if (text === undefined) return [];
  const manifest: unknown = JSON.parse(text);
  if (!isRecord(manifest)) return [];
  const violations: Violation[] = [];
  const bundled = manifest['bundledDependencies'] ?? manifest['bundleDependencies'];
  const pnpm = manifest['pnpm'];
  const files = Array.isArray(manifest['files']) ? manifest['files'] : [];
  const dependencies = isRecord(manifest['dependencies']) ? Object.keys(manifest['dependencies']) : [];
  for (const name of names) {
    if ((Array.isArray(bundled) && bundled.includes(name)) || (bundled === true && dependencies.includes(name))) violations.push({ subject: name, message: `is bundled by ${path}` });
    const listed = files.find((entry) => typeof entry === 'string' && folderNamedAfter(entry, name, true) !== undefined);
    if (listed !== undefined) violations.push({ subject: name, message: `is named in the files of ${path} as ${String(listed)}` });
    for (const field of MODIFYING_FIELDS) {
      const declared = isRecord(pnpm) ? pnpm[field] : undefined;
      const selector = isRecord(declared) ? Object.keys(declared).find((key) => selectorNamesPackage(key, name)) : undefined;
      if (selector !== undefined) violations.push({ subject: name, message: `is in ${field} of ${path} as ${selector} (modified)` });
    }
  }
  return violations;
}

function workspaceFileProblems(root: string, names: readonly string[]): Violation[] {
  const text = readInside(root, 'pnpm-workspace.yaml');
  if (text === undefined) return [];
  const document = parseYamlSubset(text);
  const violations: Violation[] = [];
  for (const field of MODIFYING_FIELDS) {
    const declared = document[field];
    if (!isMap(declared)) continue;
    for (const name of names) {
      const selector = Object.keys(declared).find((key) => selectorNamesPackage(key, name));
      if (selector !== undefined) violations.push({ subject: name, message: `is in ${field} of pnpm-workspace.yaml as ${selector} (modified)` });
    }
  }
  return violations;
}

function namesPatch(basename: string, name: string): boolean {
  return [name.replaceAll('/', '__'), name.replaceAll('/', '+'), name].some((form) => basename.startsWith(form) && PATCH_VERSION_SUFFIX.test(basename.slice(form.length)));
}

function copyProblems(files: readonly string[], names: readonly string[]): Violation[] {
  const violations: Violation[] = [];
  for (const name of names) {
    const copies = new Map<string, string[]>();
    const patches: string[] = [];
    for (const path of files) {
      const copy = folderNamedAfter(path, name);
      if (copy !== undefined) copies.set(copy, [...(copies.get(copy) ?? []), path]);
      if (PATCH_EXTENSION.test(path) && namesPatch(path.split('/').at(-1) ?? path, name)) patches.push(path);
    }
    for (const [, paths] of copies) {
      const more = paths.length > 1 ? ` (and ${paths.length - 1} more)` : '';
      violations.push({ subject: `${name}: ${paths[0] ?? ''}`, message: `has a copy in the repo${more} (vendored)` });
    }
    for (const path of patches) violations.push({ subject: `${name}: ${path}`, message: 'is patched by a patch file (modified)' });
  }
  return violations;
}

export function checkExceptedArtifacts(root: string, lock: ProjectLock, exceptions: readonly LicenceException[]): Violation[] {
  const names = exceptedNames(exceptions);
  if (names.length === 0) return [];
  const violations = copyProblems(listRepoFiles(root), names);
  for (const name of names) {
    for (const key of lock.declaredChanges) if (selectorNamesPackage(key, name)) violations.push({ subject: name, message: `is in the lockfile overrides or patchedDependencies as ${key} (modified)` });
  }
  for (const folder of workspaceFolders(root)) violations.push(...manifestProblems(root, folder, names));
  violations.push(...workspaceFileProblems(root, names));
  return violations;
}
