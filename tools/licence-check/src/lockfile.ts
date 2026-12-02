import { posix } from 'node:path';
import { CheckCouldNotRun } from './errors.ts';
import { isMap, parseYamlSubset, splitDocuments, type YamlMap, type YamlNode } from './yaml-subset.ts';

export const SUPPORTED_LOCKFILE_VERSION = '9.0';
const KNOWN_SECTIONS = new Set(['lockfileVersion', 'settings', 'importers', 'packages', 'snapshots', 'overrides', 'patchedDependencies', 'catalogs', 'time', 'ignoredOptionalDependencies', 'pnpmfileChecksum', 'packageExtensionsChecksum']);
const PRODUCTION_GROUPS = ['dependencies', 'optionalDependencies'] as const;
const DEVELOPMENT_GROUP = 'devDependencies';
export type DependencyGroup = (typeof PRODUCTION_GROUPS)[number] | typeof DEVELOPMENT_GROUP;
const ALL_GROUPS: readonly DependencyGroup[] = [...PRODUCTION_GROUPS, DEVELOPMENT_GROUP];
const BOOTSTRAP_KEYS = new Set(['configDependencies', 'packageManagerDependencies']);
const LINK_PREFIX = 'link:';

export interface LockPackage {
  readonly identity: string;
  readonly name: string;
  readonly version: string;
}

export interface Snapshot {
  readonly key: string;
  readonly identity: string;
  readonly edges: readonly string[];
  readonly optional: boolean;
}

export interface Importer {
  readonly path: string;
  readonly production: readonly string[];
  readonly development: readonly string[];
  readonly productionLinks: readonly string[];
  readonly developmentLinks: readonly string[];
  readonly pins: ReadonlyMap<string, ImporterPin>;
  readonly links: readonly string[];
}

export interface ImporterPin {
  readonly group: DependencyGroup;
  readonly specifier: string;
  readonly resolved: string;
}

export interface ProjectLock {
  readonly declaredChanges: readonly string[];
  readonly packages: ReadonlyMap<string, LockPackage>;
  readonly snapshots: ReadonlyMap<string, Snapshot>;
  readonly importers: ReadonlyMap<string, Importer>;
}

export function identityOfKey(key: string): LockPackage {
  const bare = key.split('(')[0] ?? key;
  const at = bare.lastIndexOf('@');
  if (at <= 0) throw new CheckCouldNotRun(`pnpm-lock.yaml holds a package key the lockfile reader does not know: ${key}`);
  return { identity: bare, name: bare.slice(0, at), version: bare.slice(at + 1) };
}

function section(document: YamlMap, name: string): YamlMap {
  const node = document[name];
  if (node === undefined) return {};
  if (!isMap(node)) throw new CheckCouldNotRun(`pnpm-lock.yaml section ${name} has a shape the lockfile reader does not know`);
  return node;
}

function requireVersion(document: YamlMap): void {
  const version = document['lockfileVersion'];
  if (version !== SUPPORTED_LOCKFILE_VERSION) throw new CheckCouldNotRun(`pnpm-lock.yaml has lockfileVersion ${typeof version === 'string' ? version : 'missing'}, and only ${SUPPORTED_LOCKFILE_VERSION} is supported`);
  for (const name of Object.keys(document)) {
    if (!KNOWN_SECTIONS.has(name)) throw new CheckCouldNotRun(`pnpm-lock.yaml has the section ${name}, which the lockfile reader does not know`);
  }
}

function isBootstrap(document: YamlMap): boolean {
  const importers = Object.values(section(document, 'importers'));
  return importers.length > 0 && importers.every((importer) => isMap(importer) && Object.keys(importer).length > 0 && Object.keys(importer).every((key) => BOOTSTRAP_KEYS.has(key)));
}

function referenceKey(name: string, reference: string, where: string): string {
  if (!/^\d/.test(reference)) throw new CheckCouldNotRun(`pnpm-lock.yaml ${where} refers to ${name} in a form the lockfile reader does not know`);
  return `${name}@${reference}`;
}

function readGroup(importerPath: string, group: YamlNode | undefined): { keys: string[]; links: string[]; specifiers: Map<string, { specifier: string; resolved: string }> } {
  const keys: string[] = [];
  const links: string[] = [];
  const specifiers = new Map<string, { specifier: string; resolved: string }>();
  if (group === undefined) return { keys, links, specifiers };
  if (!isMap(group)) throw new CheckCouldNotRun(`pnpm-lock.yaml importer ${importerPath} has a dependency group the lockfile reader does not know`);
  for (const [name, entry] of Object.entries(group)) {
    if (!isMap(entry) || typeof entry['version'] !== 'string' || typeof entry['specifier'] !== 'string') throw new CheckCouldNotRun(`pnpm-lock.yaml importer ${importerPath} has an entry for ${name} the lockfile reader does not know`);
    specifiers.set(name, { specifier: entry['specifier'], resolved: entry['version'] });
    if (entry['version'].startsWith(LINK_PREFIX)) links.push(posix.normalize(posix.join(importerPath, entry['version'].slice(LINK_PREFIX.length))));
    else keys.push(referenceKey(name, entry['version'], `importer ${importerPath}`));
  }
  return { keys, links, specifiers };
}

function readImporters(document: YamlMap): Map<string, Importer> {
  const importers = new Map<string, Importer>();
  for (const [path, node] of Object.entries(section(document, 'importers'))) {
    if (!isMap(node)) throw new CheckCouldNotRun(`pnpm-lock.yaml importer ${path} has a shape the lockfile reader does not know`);
    const groups = new Map<DependencyGroup, ReturnType<typeof readGroup>>();
    for (const name of ALL_GROUPS) groups.set(name, readGroup(path, node[name]));
    const pins = new Map<string, ImporterPin>();
    for (const [group, read] of groups) {
      for (const [name, pin] of read.specifiers) {
        if (pins.has(name)) throw new CheckCouldNotRun(`pnpm-lock.yaml importer ${path} lists ${name} in more than one dependency group`);
        pins.set(name, { group, ...pin });
      }
    }
    const production = PRODUCTION_GROUPS.map((name) => groups.get(name));
    importers.set(path, {
      path,
      production: production.flatMap((group) => group?.keys ?? []),
      development: groups.get(DEVELOPMENT_GROUP)?.keys ?? [],
      productionLinks: production.flatMap((group) => group?.links ?? []),
      developmentLinks: groups.get(DEVELOPMENT_GROUP)?.links ?? [],
      pins,
      links: [...production.flatMap((group) => group?.links ?? []), ...(groups.get(DEVELOPMENT_GROUP)?.links ?? [])],
    });
  }
  return importers;
}

function readSnapshots(document: YamlMap): Map<string, Snapshot> {
  const snapshots = new Map<string, Snapshot>();
  for (const [key, node] of Object.entries(section(document, 'snapshots'))) {
    if (!isMap(node)) throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${key} has a shape the lockfile reader does not know`);
    const edges: string[] = [];
    for (const group of ['dependencies', 'optionalDependencies']) {
      const dependencies = node[group];
      if (dependencies === undefined) continue;
      if (!isMap(dependencies)) throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${key} has a ${group} group the lockfile reader does not know`);
      for (const [name, reference] of Object.entries(dependencies)) {
        if (typeof reference !== 'string') throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${key} has an entry for ${name} the lockfile reader does not know`);
        if (reference.startsWith(LINK_PREFIX)) throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${key} links ${name} to a path, which the lockfile reader cannot validate`);
        edges.push(referenceKey(name, reference, `snapshot ${key}`));
      }
    }
    const optional = node['optional'];
    if (optional !== undefined && optional !== 'true' && optional !== 'false') throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${key} has an optional field the lockfile reader does not know`);
    snapshots.set(key, { key, identity: identityOfKey(key).identity, edges, optional: optional === 'true' });
  }
  return snapshots;
}

function readPackages(document: YamlMap): Map<string, LockPackage> {
  const packages = new Map<string, LockPackage>();
  for (const [key, node] of Object.entries(section(document, 'packages'))) {
    if (!isMap(node)) throw new CheckCouldNotRun(`pnpm-lock.yaml packages entry ${key} has a shape the lockfile reader does not know`);
    const entry = identityOfKey(key);
    if (entry.identity !== key) throw new CheckCouldNotRun(`pnpm-lock.yaml packages entry ${key} is peer-qualified, which the lockfile reader does not know`);
    packages.set(key, entry);
  }
  return packages;
}

export function parseLockfile(text: string): ProjectLock {
  const documents = splitDocuments(text).map(parseYamlSubset);
  if (documents.length === 0) throw new CheckCouldNotRun('pnpm-lock.yaml holds no document');
  for (const document of documents) requireVersion(document);
  const project = documents.filter((document) => !isBootstrap(document));
  if (project.length !== 1 || project[0] === undefined) throw new CheckCouldNotRun(`pnpm-lock.yaml holds ${project.length} project documents, and exactly one is required`);
  if (Object.keys(section(project[0], 'importers')).length === 0) throw new CheckCouldNotRun('pnpm-lock.yaml project document lists no importer');
  const packages = readPackages(project[0]);
  const snapshots = readSnapshots(project[0]);
  const importers = readImporters(project[0]);
  const snapshotIdentities = new Set([...snapshots.values()].map((snapshot) => snapshot.identity));
  for (const identity of packages.keys()) if (!snapshotIdentities.has(identity)) throw new CheckCouldNotRun(`pnpm-lock.yaml packages entry ${identity} has no snapshot`);
  for (const snapshot of snapshots.values()) {
    if (!packages.has(snapshot.identity)) throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${snapshot.key} has no packages entry`);
    for (const edge of snapshot.edges) if (!snapshots.has(edge)) throw new CheckCouldNotRun(`pnpm-lock.yaml snapshot ${snapshot.key} depends on ${edge}, which has no snapshot`);
  }
  for (const importer of importers.values()) {
    for (const key of [...importer.production, ...importer.development]) if (!snapshots.has(key)) throw new CheckCouldNotRun(`pnpm-lock.yaml importer ${importer.path} depends on ${key}, which has no snapshot`);
  }
  const declaredChanges = ['overrides', 'patchedDependencies'].flatMap((name) => Object.keys(section(project[0], name)));
  return { declaredChanges, packages, snapshots, importers };
}
