import { isMap, parseYamlSubset, splitDocuments } from '../../licence-check/src/yaml-subset.ts';
import { PackError } from './errors.ts';

export interface Snapshot {
  readonly key: string;
  readonly identity: string;
  readonly edges: readonly string[];
}

const DEPENDENCY_GROUPS = ['dependencies', 'optionalDependencies'] as const;

function identityOf(key: string): string {
  return key.split('(')[0] ?? key;
}

export function readSnapshots(lockfileText: string): Map<string, Snapshot> {
  const snapshots = new Map<string, Snapshot>();
  const documents = splitDocuments(lockfileText).map(parseYamlSubset);
  if (documents.length === 0) throw new PackError('lockfile', 'the lockfile holds no document');
  for (const document of documents) {
    const section = document['snapshots'];
    if (!isMap(section)) continue;
    for (const [key, node] of Object.entries(section)) {
      const edges: string[] = [];
      if (isMap(node)) {
        for (const group of DEPENDENCY_GROUPS) {
          const dependencies = node[group];
          if (!isMap(dependencies)) continue;
          for (const [name, reference] of Object.entries(dependencies)) if (typeof reference === 'string') edges.push(`${name}@${reference}`);
        }
      }
      snapshots.set(key, { key, identity: identityOf(key), edges });
    }
  }
  return snapshots;
}

export function closureEdges(lockfileText: string, rootIdentities: readonly string[]): string[] {
  const snapshots = readSnapshots(lockfileText);
  const edges = new Set<string>();
  const seen = new Set<string>();
  const queue = [...snapshots.values()].filter((snapshot) => rootIdentities.includes(snapshot.identity));
  for (const root of queue) edges.add(root.identity);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next.key)) continue;
    seen.add(next.key);
    for (const edge of next.edges) {
      edges.add(`${next.identity}>${identityOf(edge)}`);
      const child = snapshots.get(edge);
      if (child !== undefined) queue.push(child);
    }
  }
  return [...edges].sort();
}

export function graphDifferences(expected: string, actual: string, rootIdentities: readonly string[]): string[] {
  const wanted = new Set(closureEdges(expected, rootIdentities));
  const found = new Set(closureEdges(actual, rootIdentities));
  return [...[...wanted].filter((edge) => !found.has(edge)).map((edge) => `missing ${edge}`), ...[...found].filter((edge) => !wanted.has(edge)).map((edge) => `unexpected ${edge}`)];
}

export function identitiesIn(edges: readonly string[]): string[] {
  return [...new Set(edges.flatMap((edge) => edge.split('>')))].sort();
}

export function missingFromNotice(identities: readonly string[], noticeText: string): string[] {
  return identities.filter((identity) => !noticeText.split('\n').some((line) => line.startsWith(`${identity} |`)));
}

export function chainsTo(lockfileText: string, prefix: string): string[] {
  const snapshots = readSnapshots(lockfileText);
  const chains: string[] = [];
  for (const snapshot of snapshots.values()) {
    if (snapshot.identity.startsWith(prefix)) chains.push(snapshot.identity);
    for (const edge of snapshot.edges) if (identityOf(edge).startsWith(prefix)) chains.push(`${snapshot.identity}>${identityOf(edge)}`);
  }
  return [...new Set(chains)].sort();
}
