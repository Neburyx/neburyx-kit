import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { isAncestorOrSame, isInside } from './paths.ts';

export interface ContainedHost {
  readonly blocked: string[];
  readonly parseHost: ts.ParseConfigHost;
  createCompilerHost(options: ts.CompilerOptions): ts.CompilerHost;
}

type Entries = { files: string[]; directories: string[] };

type MatchFiles = (
  path: string,
  extensions: readonly string[] | undefined,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  useCaseSensitiveFileNames: boolean,
  currentDirectory: string,
  depth: number | undefined,
  getFileSystemEntries: (directory: string) => Entries,
  realpath: (path: string) => string,
) => string[];

// TypeScript exposes its directory matcher only as an internal function. The version is pinned exactly; if it ever
// disappears, the check fails loudly instead of falling back to an unguarded listing.
function directoryMatcher(): MatchFiles {
  const found: unknown = Reflect.get(ts, 'matchFiles');
  if (typeof found !== 'function') throw new Error('the pinned TypeScript no longer exposes its directory matcher, so contained discovery cannot run');
  return found as MatchFiles;
}

export function createContainedHost(repoRoot: string): ContainedHost {
  const blocked: string[] = [];
  const allowed = (path: string): boolean => isInside(repoRoot, path);
  const record = (path: string): void => void (blocked.includes(path) || blocked.push(path));
  const deny = (path: string): false => {
    record(path);
    return false;
  };
  // Silent only for a speculative ancestor lookup: `<ancestor of the repo>/node_modules/...` or `<ancestor>/package.json`.
  // A concrete target (an alias match, a linked dependency, a configured root) is never silent, whatever its spelling.
  const isAncestorLookup = (path: string): boolean => {
    const normal = path.split('\\').join('/');
    const marker = normal.indexOf('/node_modules');
    const base = marker >= 0 ? normal.slice(0, marker) : normal.endsWith('/package.json') ? normal.slice(0, -'/package.json'.length) : undefined;
    if (base === undefined) return false;
    const ancestor = base === '' ? '/' : base;
    return isAncestorOrSame(ancestor, repoRoot) && !isInside(repoRoot, ancestor);
  };
  const probe = (path: string): false => (isAncestorLookup(path) ? false : deny(path));

  // Every directory entry is classified with lstat first; a link is followed only when its target stays inside the repo.
  const listEntries = (directory: string): Entries => {
    const files: string[] = [];
    const directories: string[] = [];
    try {
      for (const name of readdirSync(directory || '.')) {
        const path = join(directory, name);
        const kind = lstatSync(path, { throwIfNoEntry: false });
        if (!kind) continue;
        if (kind.isSymbolicLink() && !allowed(path)) {
          record(path);
          continue;
        }
        const target = kind.isSymbolicLink() ? statSync(path, { throwIfNoEntry: false }) : kind;
        if (target?.isFile()) files.push(name);
        else if (target?.isDirectory()) directories.push(name);
      }
    } catch {
      return { files: [], directories: [] };
    }
    return { files: files.sort(), directories: directories.sort() };
  };
  const entries = (directory: string): Entries => {
    if (allowed(directory)) return listEntries(directory);
    deny(directory);
    return { files: [], directories: [] };
  };
  const realpath = (path: string): string => {
    if (!allowed(path)) {
      record(path);
      return path;
    }
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  const readFile = (path: string): string | undefined => {
    if (allowed(path)) return ts.sys.readFile(path);
    deny(path);
    return undefined;
  };
  const readDirectory = (path: string, extensions?: readonly string[], excludes?: readonly string[], includes?: readonly string[], depth?: number): string[] =>
    directoryMatcher()(path, extensions, excludes, includes, ts.sys.useCaseSensitiveFileNames, ts.sys.getCurrentDirectory(), depth, entries, realpath);

  const parseHost: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    readDirectory,
    fileExists: (path) => (allowed(path) ? ts.sys.fileExists(path) : probe(path)),
    readFile,
  };
  return {
    blocked,
    parseHost,
    createCompilerHost(options) {
      const host = ts.createCompilerHost(options);
      const original = host.getSourceFile.bind(host);
      host.fileExists = (path) => (allowed(path) ? ts.sys.fileExists(path) : probe(path));
      host.readFile = readFile;
      host.directoryExists = (path) => (allowed(path) ? ts.sys.directoryExists(path) : probe(path));
      host.getDirectories = (path) => (allowed(path) ? listEntries(path).directories : (deny(path), []));
      host.realpath = realpath;
      host.readDirectory = readDirectory;
      host.getSourceFile = (path, languageVersion, onError, shouldCreate) => {
        if (allowed(path)) return original(path, languageVersion, onError, shouldCreate);
        deny(path);
        return undefined;
      };
      return host;
    },
  };
}

// A host that knows exactly one in-memory file and nothing else on disk: for single-file symbol analysis.
export function createMemoryHost(options: ts.CompilerOptions, fileName: string, source: ts.SourceFile): ts.CompilerHost {
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (requested) => (requested === fileName ? source : undefined);
  host.fileExists = (path) => path === fileName;
  host.readFile = (path) => (path === fileName ? source.text : undefined);
  host.directoryExists = () => false;
  host.getDirectories = () => [];
  host.realpath = (path) => path;
  host.readDirectory = () => [];
  host.getCurrentDirectory = () => dirname(fileName);
  return host;
}
