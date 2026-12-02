import type { ProjectLock } from './lockfile.ts';
import { identityOfKey } from './lockfile.ts';

export type Scope = 'runtime' | 'dev';

export interface Reach {
  readonly scope: Scope;
  readonly via: readonly string[];
}

function walk(lock: ProjectLock, starts: ReadonlyArray<{ readonly key: string; readonly root: string }>, reached: Map<string, readonly string[]>): void {
  const queue = starts.map((start) => ({ key: start.key, path: [start.root, start.key] }));
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || reached.has(current.key)) continue;
    reached.set(current.key, current.path);
    for (const edge of lock.snapshots.get(current.key)?.edges ?? []) queue.push({ key: edge, path: [...current.path, edge] });
  }
}

export function classifyScopes(lock: ProjectLock, peerNames: ReadonlyMap<string, ReadonlySet<string>> = new Map(), peersFromRoot = true): Map<string, Reach> {
  const production = new Map<string, readonly string[]>();
  const development = new Map<string, readonly string[]>();
  const rootImporter = lock.importers.get('.');
  const peerRoots = [...peerNames].flatMap(([path, names]) => {
    const own = lock.importers.get(path);
    const sources = [own, peersFromRoot ? rootImporter : undefined].filter((importer) => importer !== undefined);
    return [...names].flatMap((name) => {
      const found = sources.map((importer) => [...importer.production, ...importer.development].find((key) => identityOfKey(key).name === name)).find((key) => key !== undefined);
      return found === undefined ? [] : [{ key: found, root: `${path} (peer)` }];
    });
  });
  walk(lock, [...[...lock.importers.values()].flatMap((importer) => importer.production.map((key) => ({ key, root: importer.path }))), ...peerRoots], production);
  walk(lock, [...lock.importers.values()].flatMap((importer) => importer.development.map((key) => ({ key, root: importer.path }))), development);
  const scopes = new Map<string, Reach>();
  for (const [key, via] of development) scopes.set(identityOfKey(key).identity, { scope: 'dev', via });
  for (const [key, via] of production) scopes.set(identityOfKey(key).identity, { scope: 'runtime', via });
  return scopes;
}
