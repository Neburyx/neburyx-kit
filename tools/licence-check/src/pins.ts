import { readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { readInside, resolveInside } from './contained.ts';
import { CheckCouldNotRun } from './errors.ts';
import type { DependencyGroup, ProjectLock } from './lockfile.ts';
import { parseYamlSubset } from './yaml-subset.ts';
import type { Violation } from './violation.ts';

const DEPENDENCY_GROUPS: readonly DependencyGroup[] = ['optionalDependencies', 'dependencies', 'devDependencies'];
const EXACT_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const WORKSPACE_PROTOCOL = 'workspace:';
const WORKSPACE_FILE = 'pnpm-workspace.yaml';
const FOLDER_PATTERN = /^([^*!{}[\]?]+)\/\*$/;

export function isExactVersion(specifier: string): boolean {
  return EXACT_VERSION.test(specifier);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function workspaceFolders(root: string): string[] {
  const text = readInside(root, WORKSPACE_FILE);
  const folders = ['.'];
  if (text === undefined) return folders;
  const patterns = parseYamlSubset(text)['packages'];
  if (patterns === undefined) return folders;
  if (!Array.isArray(patterns)) throw new CheckCouldNotRun(`${WORKSPACE_FILE} lists its packages in a form the pin check does not read; use a block list`);
  for (const pattern of patterns) {
    const match = FOLDER_PATTERN.exec(pattern);
    if (match?.[1] === undefined) throw new CheckCouldNotRun(`${WORKSPACE_FILE} lists the pattern ${pattern}, which the pin check does not read`);
    const real = resolveInside(root, match[1]);
    if (real === undefined) continue;
    for (const entry of readdirSync(real, { withFileTypes: true })) if (entry.isDirectory()) folders.push(`${match[1]}/${entry.name}`);
  }
  return folders;
}

export function resolvesPeersFromWorkspaceRoot(root: string): boolean {
  const workspace = readInside(root, WORKSPACE_FILE);
  const fromWorkspace = workspace === undefined ? undefined : parseYamlSubset(workspace)['resolvePeersFromWorkspaceRoot'];
  return fromWorkspace !== 'false';
}

export interface WorkspaceManifest {
  readonly folder: string;
  readonly name: string | undefined;
  readonly version: string | undefined;
  readonly label: string;
  readonly isPrivate: boolean;
  readonly pins: ReadonlyMap<string, { group: DependencyGroup; specifier: string }>;
  readonly peers: ReadonlySet<string>;
}

export function readWorkspaceManifests(root: string): WorkspaceManifest[] {
  const manifests: WorkspaceManifest[] = [];
  for (const folder of workspaceFolders(root)) {
    const label = folder === '.' ? 'package.json' : `${folder}/package.json`;
    const text = readInside(root, label);
    if (text === undefined) continue;
    let manifest: unknown;
    try {
      manifest = JSON.parse(text);
    } catch {
      throw new CheckCouldNotRun(`${label} is not valid JSON`);
    }
    if (!isRecord(manifest)) throw new CheckCouldNotRun(`${label} is not a package manifest`);
    const pins = new Map<string, { group: DependencyGroup; specifier: string }>();
    for (const group of DEPENDENCY_GROUPS) {
      const entries = manifest[group];
      if (entries === undefined) continue;
      if (!isRecord(entries)) throw new CheckCouldNotRun(`${label} has a ${group} field that is not an object`);
      for (const [name, specifier] of Object.entries(entries)) {
        if (typeof specifier !== 'string') throw new CheckCouldNotRun(`${label} declares ${name} in ${group} with a value that is not a string`);
        if (!pins.has(name)) pins.set(name, { group, specifier });
      }
    }
    const peerEntries = manifest['peerDependencies'];
    manifests.push({ folder, name: typeof manifest['name'] === 'string' ? manifest['name'] : undefined, version: typeof manifest['version'] === 'string' ? manifest['version'] : undefined, label, isPrivate: manifest['private'] === true, pins, peers: new Set(isRecord(peerEntries) ? Object.keys(peerEntries) : []) });
  }
  return manifests;
}

export function publishablePeers(manifests: readonly WorkspaceManifest[]): Map<string, ReadonlySet<string>> {
  return new Map(manifests.filter((manifest) => !manifest.isPrivate).map((manifest) => [manifest.folder, manifest.peers]));
}

function satisfiesWorkspaceRange(range: string, version: string | undefined): boolean {
  if (range === '*' || range === '^' || range === '~') return true;
  if (version === undefined) return false;
  if (isExactVersion(range)) return range === version;
  const operator = range.slice(0, 1);
  const base = range.slice(1);
  if ((operator !== '^' && operator !== '~') || !isExactVersion(base)) return false;
  const [wantedMajor, wantedMinor] = base.split('.');
  const [major, minor] = version.split('.');
  return operator === '^' ? major === wantedMajor : major === wantedMajor && minor === wantedMinor;
}

function resolvedVersion(reference: string): string {
  return reference.split('(')[0] ?? reference;
}

export function checkPins(manifests: readonly WorkspaceManifest[], lock: ProjectLock): Violation[] {
  const violations: Violation[] = [];
  const folders = new Set(manifests.map((manifest) => manifest.folder));
  for (const manifest of manifests) {
    const importer = lock.importers.get(manifest.folder);
    if (importer === undefined) {
      for (const name of manifest.pins.keys()) violations.push({ subject: name, message: `is pinned in ${manifest.label} but the lockfile has no importer for ${manifest.folder}` });
      continue;
    }
    for (const [name, pin] of manifest.pins) {
      const recorded = importer.pins.get(name);
      if (recorded === undefined) violations.push({ subject: name, message: `is pinned in ${manifest.label} but the lockfile importer does not list it` });
      else if (recorded.group !== pin.group) violations.push({ subject: name, message: `is in ${pin.group} of ${manifest.label} but in ${recorded.group} of the lockfile importer` });
      else if (recorded.specifier !== pin.specifier) violations.push({ subject: name, message: `is ${pin.specifier} in ${manifest.label} but ${recorded.specifier} in the lockfile importer` });
      else if (pin.specifier.startsWith(WORKSPACE_PROTOCOL)) {
        const spec = pin.specifier.slice(WORKSPACE_PROTOCOL.length);
        const alias = /^(@?[^@]+)@(.+)$/.exec(spec);
        const wantedName = alias?.[1] ?? name;
        const range = alias?.[2] ?? spec;
        const target = recorded.resolved.startsWith('link:') ? posix.normalize(posix.join(manifest.folder, recorded.resolved.slice('link:'.length))) : undefined;
        const member = manifests.find((candidate) => candidate.folder === target);
        if (member === undefined || member.name !== wantedName || !satisfiesWorkspaceRange(range, member.version)) violations.push({ subject: name, message: `is ${pin.specifier} in ${manifest.label} but the lockfile resolves ${recorded.resolved}, which is not the workspace package named ${wantedName} matching ${range}` });
      } else if (isExactVersion(pin.specifier) && resolvedVersion(recorded.resolved) !== pin.specifier) violations.push({ subject: name, message: `is pinned to ${pin.specifier} in ${manifest.label} but the lockfile resolves ${resolvedVersion(recorded.resolved)}` });
      if (!pin.specifier.startsWith(WORKSPACE_PROTOCOL) && !isExactVersion(pin.specifier)) violations.push({ subject: name, message: `is pinned in ${manifest.label} as ${pin.specifier}, which is not an exact version` });
    }
    for (const name of importer.pins.keys()) {
      if (!manifest.pins.has(name) && !manifest.peers.has(name)) violations.push({ subject: name, message: `is in the lockfile importer for ${importer.path} but ${manifest.label} does not declare it (stale)` });
    }
  }
  for (const importer of lock.importers.values()) {
    for (const target of importer.links) if (!folders.has(target)) violations.push({ subject: importer.path, message: `links to ${target}, which is not a workspace package with a package.json` });
    if (!folders.has(importer.path) && importer.pins.size > 0) violations.push({ subject: importer.path, message: 'is a lockfile importer whose workspace package.json was not found (stale)' });
  }
  return violations;
}
