import { builtinModules } from 'node:module';
import { posix } from 'node:path';
import ts from 'typescript';
import { SCOPE } from './pack.ts';

export interface MemberFinding {
  readonly package: string;
  readonly member: string;
  readonly rule: string;
}

/** Modules that are loaded by a worker or a command line and so are roots beside the export entries, by package folder. */
export const EXTRA_ROOTS: Readonly<Record<string, readonly string[]>> = {
  contracts: ['testing/run'],
  'graph-analysis': ['analysis-worker', 'louvain-module'],
  'grounded-answers': ['check-worker', 'judge-module', 'worker-result'],
};

const FIXED_MEMBERS = new Set(['package/package.json', 'package/README.md', 'package/CHANGELOG.md', 'package/LICENSE', 'package/NOTICE']);
const FORBIDDEN_NAMES = ['.test.', '.spec.', 'louvain-holding', 'sample-sync-module', 'rank-and-group-probe', 'test-support'] as const;
const BUILTINS = new Set(builtinModules);
/** A string that names a TypeScript file (a bare `'.ts'` extension is not a file name). It does not see a `.ts` name built by joining strings at run time. */
const TS_URL = /['"`][^'"`\n]*[\w}/](?<!\.d)\.ts['"`]/;

/** The shape of a tarball's members only: allowed names, no test-only names, no TypeScript source. */
export function memberFindings(pkg: string, members: readonly string[], hasSchemas: boolean): MemberFinding[] {
  const found: MemberFinding[] = [];
  for (const member of members) {
    const forbidden = FORBIDDEN_NAMES.find((name) => member.includes(name));
    if (forbidden !== undefined) found.push({ package: pkg, member, rule: `a member name holds ${forbidden}` });
    else if (member.endsWith('.ts') && !member.endsWith('.d.ts')) found.push({ package: pkg, member, rule: 'a TypeScript source file is shipped' });
    else if (!(FIXED_MEMBERS.has(member) || /^package\/dist\/.+(?:\.js|\.d\.ts)$/.test(member) || (hasSchemas && member.startsWith('package/schemas/')))) found.push({ package: pkg, member, rule: 'a member that is not allowed' });
  }
  return found;
}

type Manifest = Record<string, unknown>;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The staged manifest: no workspace range, no private flag, every sibling range the sibling's exact version, every export target a member. */
export function manifestFindings(pkg: string, manifest: Manifest, members: readonly string[], siblingVersions: Readonly<Record<string, string>>): MemberFinding[] {
  const found: MemberFinding[] = [];
  const at = (member: string, rule: string): void => void found.push({ package: pkg, member, rule });
  if (manifest.private !== undefined) at('package.json', 'the private flag is present');
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(record(manifest[field]))) {
      if (typeof range === 'string' && range.startsWith('workspace:')) at('package.json', `${field} holds a workspace range for ${name}`);
      else if (name.startsWith(SCOPE) && range !== siblingVersions[name.slice(SCOPE.length)]) at('package.json', `${field} holds ${String(range)} for ${name}, not the sibling's exact version`);
    }
  }
  const have = new Set(members);
  for (const [subpath, target] of Object.entries(record(manifest.exports))) {
    for (const file of Object.values(record(target))) {
      if (typeof file !== 'string' || !have.has(`package/${file.replace(/^\.\//, '')}`)) at('package.json', `the export ${subpath} points at a file that is not a member`);
    }
  }
  return found;
}

function packageName(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier);
}

/** The shipped `dist` files by path under `dist/` (no `package/` prefix), with their text. */
export type DistFiles = Readonly<Record<string, string>>;

/**
 * Reachability (a module is its `.js` and its `.d.ts` together: a type-only re-export keeps a module reachable through the declaration) from the roots (the export entries of the staged manifest and the package's extra roots), undeclared imports, `.ts` URLs, and
 * declarations that refer to a file that was not shipped.
 */
export function graphFindings(pkg: string, files: DistFiles, manifest: Manifest, extraRoots: readonly string[]): MemberFinding[] {
  const found: MemberFinding[] = [];
  const at = (member: string, rule: string): void => void found.push({ package: pkg, member: `dist/${member}`, rule });
  const declared = new Set([...Object.keys(record(manifest.dependencies)), ...Object.keys(record(manifest.peerDependencies)), ...Object.keys(record(manifest.optionalDependencies)), String(manifest.name)]);
  const roots: string[] = [];
  for (const target of Object.values(record(manifest.exports))) {
    const entry = record(target).import;
    if (typeof entry === 'string' && entry.startsWith('./dist/')) roots.push(entry.slice('./dist/'.length));
  }
  for (const root of extraRoots) {
    roots.push(`${root}.js`);
    if (files[`${root}.js`] === undefined) at(`${root}.js`, 'is a listed extra root and was not shipped');
  }
  const moduleOf = (path: string): string => path.replace(/(?:\.d\.ts|\.js)$/, '');
  const edges = new Map<string, string[]>();
  for (const [path, text] of Object.entries(files)) {
    const next: string[] = [];
    for (const imported of ts.preProcessFile(text, true, true).importedFiles) {
      const specifier = imported.fileName;
      if (specifier.startsWith('.')) {
        const target = posix.normalize(posix.join(posix.dirname(path), specifier));
        const js = target.replace(/\.js$/, '');
        if (files[`${js}.js`] === undefined && files[`${js}.d.ts`] === undefined) at(path, `refers to ${specifier}, which was not shipped`);
        next.push(js);
      } else if (!specifier.startsWith('node:') && !BUILTINS.has(specifier) && !declared.has(packageName(specifier))) at(path, `imports ${packageName(specifier)}, which the staged manifest does not declare`);
    }
    if (path.endsWith('.js') && TS_URL.test(text)) at(path, 'holds a .ts file name or URL');
    const own = path.replace(/(?:\.d\.ts|\.js)$/, '');
    edges.set(own, [...(edges.get(own) ?? []), ...next]);
  }
  const reached = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const path = queue.pop();
    if (path === undefined) continue;
    const module = moduleOf(path);
    if (reached.has(module)) continue;
    reached.add(module);
    queue.push(...(edges.get(module) ?? []));
  }
  for (const path of Object.keys(files)) {
    if (!reached.has(moduleOf(path))) at(path, 'is not reachable from an export entry or a listed root');
  }
  return found;
}
