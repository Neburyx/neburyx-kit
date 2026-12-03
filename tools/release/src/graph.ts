import { isMap, parseYamlSubset, splitDocuments } from '../../licence-check/src/yaml-subset.ts';
import { PackError } from './errors.ts';

export interface Snapshot {
  readonly key: string;
  readonly identity: string;
  readonly edges: readonly string[];
  /** The edges the lockfile lists under `optionalDependencies`. */
  readonly optionalEdges: ReadonlySet<string>;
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
      const optionalEdges = new Set<string>();
      if (isMap(node)) {
        for (const group of DEPENDENCY_GROUPS) {
          const dependencies = node[group];
          if (!isMap(dependencies)) continue;
          for (const [name, reference] of Object.entries(dependencies)) {
            if (typeof reference !== 'string') continue;
            edges.push(`${name}@${reference}`);
            if (group === 'optionalDependencies') optionalEdges.add(`${name}@${reference}`);
          }
        }
      }
      snapshots.set(key, { key, identity: identityOf(key), edges, optionalEdges });
    }
  }
  return snapshots;
}

/** The names each package declares as a peer dependency, by identity, from the `packages` section of a lockfile. */
function declaredPeers(lockfileText: string): Map<string, Set<string>> {
  const peers = new Map<string, Set<string>>();
  for (const document of splitDocuments(lockfileText).map(parseYamlSubset)) {
    const section = document['packages'];
    if (!isMap(section)) continue;
    for (const [identity, node] of Object.entries(section)) {
      const declared = isMap(node) ? node['peerDependencies'] : undefined;
      if (isMap(declared)) peers.set(identity, new Set(Object.keys(declared)));
    }
  }
  return peers;
}

/** An edge a comparison may leave out: to a package the install does not hold at all, that the parent declares as a peer or lists as optional. */
export type Forgive = (parent: Snapshot, edge: string) => boolean;

function traverse(lockfileText: string, rootIdentities: readonly string[], keyed: boolean, forgive?: Forgive): string[] {
  const snapshots = readSnapshots(lockfileText);
  const edges = new Set<string>();
  const seen = new Set<string>();
  const label = (key: string): string => (keyed ? key : identityOf(key));
  const missingRoots = rootIdentities.filter((root) => ![...snapshots.values()].some((snapshot) => snapshot.identity === root));
  if (missingRoots.length > 0) throw new PackError('lockfile', `the lockfile holds no snapshot for ${missingRoots.join(', ')}`);
  const queue = [...snapshots.values()].filter((snapshot) => rootIdentities.includes(snapshot.identity));
  for (const root of queue) edges.add(label(root.key));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next.key)) continue;
    seen.add(next.key);
    for (const edge of next.edges) {
      if (edge.includes('@link:')) continue;
      if (forgive?.(next, edge) === true) continue;
      const child = snapshots.get(edge);
      if (child === undefined) throw new PackError('lockfile', `the lockfile holds no snapshot for ${identityOf(edge)}, a dependency of ${next.identity}`);
      edges.add(`${label(next.key)}>${label(child.key)}`);
      queue.push(child);
    }
  }
  return [...edges].sort();
}

export function closureEdges(lockfileText: string, rootIdentities: readonly string[]): string[] {
  return traverse(lockfileText, rootIdentities, false);
}

/** Splits a snapshot key into its identity and its top-level peer groups, each `name@version` with any nested groups. */
function peerGroups(key: string): { identity: string; groups: string[] } {
  const identity = identityOf(key);
  const groups: string[] = [];
  let depth = 0;
  let start = -1;
  for (let index = identity.length; index < key.length; index += 1) {
    const char = key[index];
    if (char === '(') {
      if (depth === 0) start = index + 1;
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) groups.push(key.slice(start, index));
    }
  }
  return { identity, groups };
}

/** The key without the peer groups whose package is not installed at all, at any depth; a peer installed at another version stays, so it still differs. */
function withoutAbsentPeers(key: string, installed: ReadonlySet<string>): string {
  const { identity, groups } = peerGroups(key);
  const kept = groups.filter((group) => installed.has(nameOf(group))).map((group) => `(${withoutAbsentPeers(group, installed)})`);
  return `${identity}${kept.join('')}`;
}

function nameOf(identity: string): string {
  return identityOf(identity).slice(0, identityOf(identity).lastIndexOf('@'));
}

function nameOfEdge(edge: string): string {
  return edge.slice(0, edge.indexOf('@', 1));
}

function forgiveness(expected: string, installed: ReadonlySet<string>): { forgive: Forgive; forgiven: Set<string> } {
  const peers = declaredPeers(expected);
  const forgiven = new Set<string>();
  const forgive: Forgive = (parent, edge) => {
    const child = nameOfEdge(edge);
    if (installed.has(child)) return false;
    if (!parent.optionalEdges.has(edge) && peers.get(parent.identity)?.has(child) !== true) return false;
    forgiven.add(`${parent.identity}>${child}`);
    return true;
  };
  return { forgive, forgiven };
}

function installedNames(actual: string): Set<string> {
  return new Set([...readSnapshots(actual).values()].map((snapshot) => nameOf(snapshot.identity)));
}

/** The edges of the kit lockfile that `graphDifferences` leaves out, to be listed in the release record. */
export function forgivenEdges(expected: string, actual: string, rootIdentities: readonly string[]): string[] {
  const { forgive, forgiven } = forgiveness(expected, installedNames(actual));
  traverse(expected, rootIdentities, true, forgive);
  return [...forgiven].sort();
}

/**
 * Compares the third-party graph of the kit lockfile with the installed one. A peer group the install does not hold at all is ignored in a key, and an edge to a package the
 * install does not hold at all is left out only when the parent declares it as a peer or lists it as optional; a required dependency that is missing, and a package held at another version, are differences.
 */
export function graphDifferences(expected: string, actual: string, rootIdentities: readonly string[]): string[] {
  const installed = installedNames(actual);
  const normalize = (edge: string): string => edge.split('>').map((label) => withoutAbsentPeers(label, installed)).join('>');
  const wanted = new Set(traverse(expected, rootIdentities, true, forgiveness(expected, installed).forgive).map(normalize));
  const found = new Set(traverse(actual, rootIdentities, true).map(normalize));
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
