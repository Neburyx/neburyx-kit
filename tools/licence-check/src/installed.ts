import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { readInside, resolveInside } from './contained.ts';
import { CheckCouldNotRun } from './errors.ts';
import { identityOfKey, type ProjectLock } from './lockfile.ts';
import type { Violation } from './violation.ts';

const MODULES_FILE = 'node_modules/.modules.yaml';
const HASH_LENGTH = 32;
const HASH_SEPARATOR_LENGTH = 1;

export interface InstalledPackage {
  readonly identity: string;
  readonly licence: string | undefined;
}

export interface InstalledTree {
  readonly installed: ReadonlyMap<string, readonly InstalledPackage[]>;
  readonly skipped: ReadonlySet<string>;
  readonly violations: readonly Violation[];
}

interface StoreSettings {
  readonly storePath: string;
  readonly maxLength: number;
  readonly skipped: ReadonlySet<string>;
}

export function storeFolderName(key: string, maxLength: number): string {
  const name = key.replaceAll('/', '+').replace(/\)$/, '').replace(/\)\(|\(|\)/g, '_');
  if (name.length <= maxLength) return name;
  const digest = createHash('sha256').update(name).digest('hex').slice(0, HASH_LENGTH);
  return `${name.slice(0, maxLength - HASH_LENGTH - HASH_SEPARATOR_LENGTH)}_${digest}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSettings(root: string): StoreSettings {
  const text = readInside(root, MODULES_FILE);
  if (text === undefined) throw new CheckCouldNotRun('node_modules/.modules.yaml is missing, so the install cannot be read; run pnpm install first');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CheckCouldNotRun('node_modules/.modules.yaml is not in the form the install reader knows');
  }
  if (!isRecord(parsed)) throw new CheckCouldNotRun('node_modules/.modules.yaml is not in the form the install reader knows');
  if (parsed['nodeLinker'] !== 'isolated') throw new CheckCouldNotRun('the install does not use the isolated node linker, which the install reader requires');
  const { virtualStoreDir, virtualStoreDirMaxLength, skipped } = parsed;
  if (typeof virtualStoreDir !== 'string' || typeof virtualStoreDirMaxLength !== 'number' || !Array.isArray(skipped)) throw new CheckCouldNotRun('node_modules/.modules.yaml lacks the store settings the install reader needs');
  return { storePath: `node_modules/${virtualStoreDir}`, maxLength: virtualStoreDirMaxLength, skipped: new Set(skipped.filter((entry): entry is string => typeof entry === 'string')) };
}

export function normaliseLicence(manifest: Record<string, unknown>): string | undefined {
  const single = manifest['license'];
  if (typeof single === 'string' && single.trim() !== '') return single.trim();
  if (isRecord(single) && typeof single['type'] === 'string') return single['type'].trim();
  const legacy = manifest['licenses'];
  if (Array.isArray(legacy)) {
    const names = legacy.map((entry) => (isRecord(entry) && typeof entry['type'] === 'string' ? entry['type'].trim() : typeof entry === 'string' ? entry.trim() : ''));
    if (names.length > 0 && names.every((name) => name !== '')) return names.length === 1 ? (names[0] ?? undefined) : `(${names.join(' OR ')})`;
  }
  return undefined;
}

function readManifest(root: string, path: string): Record<string, unknown> | undefined {
  const text = readInside(root, path);
  if (text === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CheckCouldNotRun(`${path} is not valid JSON`);
  }
  if (!isRecord(parsed)) throw new CheckCouldNotRun(`${path} is not a package manifest`);
  return parsed;
}

function listStoreFolders(root: string, storePath: string): string[] {
  const real = resolveInside(root, storePath);
  if (real === undefined) return [];
  return readdirSync(real).filter((entry) => {
    if (entry === 'node_modules') return false;
    const inside = resolveInside(root, `${storePath}/${entry}`);
    return inside !== undefined && statSync(inside).isDirectory();
  });
}

function installedLabel(root: string, storePath: string, folder: string): string {
  const modules = `${storePath}/${folder}/node_modules`;
  const real = resolveInside(root, modules);
  if (real === undefined) return folder;
  for (const entry of readdirSync(real)) {
    const scopeFolder = entry.startsWith('@') ? resolveInside(root, `${modules}/${entry}`) : undefined;
    const names = scopeFolder !== undefined ? readdirSync(scopeFolder).map((inner) => `${entry}/${inner}`) : [entry];
    for (const name of names) {
      const manifest = readManifest(root, `${modules}/${name}/package.json`);
      if (manifest !== undefined && typeof manifest['name'] === 'string' && typeof manifest['version'] === 'string') return `${manifest['name']}@${manifest['version']}`;
    }
  }
  return folder;
}

function directModuleViolations(root: string, folders: readonly string[], storePath: string): Violation[] {
  const violations: Violation[] = [];
  const store = resolveInside(root, storePath);
  const workspaceRoots = folders.filter((folder) => folder !== '.').flatMap((folder) => resolveInside(root, folder) ?? []);
  for (const folder of folders) {
    const modulesPath = folder === '.' ? 'node_modules' : `${folder}/node_modules`;
    const modules = resolveInside(root, modulesPath);
    if (modules === undefined) continue;
    for (const entry of readdirSync(modules)) {
      if (entry.startsWith('.')) continue;
      const scopeFolder = entry.startsWith('@') && !lstatSync(join(modules, entry)).isSymbolicLink() ? resolveInside(root, `${modulesPath}/${entry}`) : undefined;
      const names = scopeFolder !== undefined ? readdirSync(scopeFolder).map((inner) => `${entry}/${inner}`) : [entry];
      for (const name of names) {
        const path = `${modulesPath}/${name}`;
        if (!lstatSync(join(root, path)).isSymbolicLink()) {
          violations.push({ subject: name, message: `is installed in ${modulesPath} but is not in the lockfile` });
          continue;
        }
        const target = resolveInside(root, path);
        const isLinked = target !== undefined && ((store !== undefined && target.startsWith(`${store}${sep}`)) || workspaceRoots.some((workspace) => target === workspace || target.startsWith(`${workspace}${sep}`)));
        if (!isLinked) violations.push({ subject: name, message: `is linked in ${modulesPath} to something that is neither the store nor a workspace package` });
      }
    }
  }
  return violations;
}

export function readInstalledTree(root: string, lock: ProjectLock, folders: readonly string[] = ['.']): InstalledTree {
  const settings = readSettings(root);
  if (resolveInside(root, settings.storePath) === undefined) {
    if (lock.snapshots.size > 0) throw new CheckCouldNotRun('no installed store was found while the lockfile lists packages; run pnpm install first');
    return { installed: new Map(), skipped: settings.skipped, violations: [] };
  }
  const violations: Violation[] = [];
  const installed = new Map<string, InstalledPackage[]>();
  const expectedFolders = new Set<string>();
  for (const snapshot of lock.snapshots.values()) {
    const { name, version, identity } = identityOfKey(snapshot.key);
    const folder = storeFolderName(snapshot.key, settings.maxLength);
    expectedFolders.add(folder);
    const manifest = readManifest(root, `${settings.storePath}/${folder}/node_modules/${name}/package.json`);
    if (manifest === undefined) {
      const isRecordedSkip = snapshot.optional && (settings.skipped.has(snapshot.key) || settings.skipped.has(identity));
      if (!isRecordedSkip) violations.push({ subject: snapshot.key, message: snapshot.optional ? 'an optional package is neither installed nor recorded as skipped' : 'is in the lockfile but is not installed' });
      continue;
    }
    if (manifest['name'] !== name || manifest['version'] !== version) {
      violations.push({ subject: snapshot.key, message: `the installed manifest says ${String(manifest['name'])}@${String(manifest['version'])}` });
      continue;
    }
    const instances = installed.get(identity) ?? [];
    instances.push({ identity, licence: normaliseLicence(manifest) });
    installed.set(identity, instances);
  }
  for (const folder of listStoreFolders(root, settings.storePath)) {
    if (!expectedFolders.has(folder)) violations.push({ subject: installedLabel(root, settings.storePath, folder), message: 'is installed but is not in the lockfile' });
  }
  violations.push(...directModuleViolations(root, folders, settings.storePath));
  return { installed, skipped: settings.skipped, violations };
}
