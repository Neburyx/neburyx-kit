import { readdirSync, statSync } from 'node:fs';
import ts from 'typescript';
import { isInside } from './paths.ts';

export interface ContainedHost {
  readonly blocked: string[];
  readonly parseHost: ts.ParseConfigHost;
  createCompilerHost(options: ts.CompilerOptions): ts.CompilerHost;
}

type MatchFiles = (
  path: string,
  extensions: readonly string[] | undefined,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  useCaseSensitiveFileNames: boolean,
  currentDirectory: string,
  depth: number | undefined,
  getFileSystemEntries: (directory: string) => { files: string[]; directories: string[] },
  realpath: (path: string) => string,
) => string[];

// TypeScript exposes its directory matcher only as an internal function. The version is pinned exactly; if it ever
// disappears, the check fails loudly instead of falling back to an unguarded listing.
function directoryMatcher(): MatchFiles {
  const found: unknown = Reflect.get(ts, 'matchFiles');
  if (typeof found !== 'function') throw new Error('the pinned TypeScript no longer exposes its directory matcher, so contained discovery cannot run');
  return found as MatchFiles;
}

function listEntries(directory: string): { files: string[]; directories: string[] } {
  const files: string[] = [];
  const directories: string[] = [];
  try {
    for (const name of readdirSync(directory || '.')) {
      const kind = statSync(`${directory}/${name}`, { throwIfNoEntry: false });
      if (kind?.isFile()) files.push(name);
      else if (kind?.isDirectory()) directories.push(name);
    }
  } catch {
    return { files: [], directories: [] };
  }
  return { files: files.sort(), directories: directories.sort() };
}

// Routine dependency lookups walk up through node_modules and package.json files outside the checkout; those are
// denied silently. Anything else denied is a local target (a path alias, a link) and is a violation.
const routineLookup = /(^|\/)(node_modules|package\.json)(\/|$)/;

export function createContainedHost(repoRoot: string): ContainedHost {
  const blocked: string[] = [];
  const allowed = (path: string): boolean => isInside(repoRoot, path);
  const readFile = (path: string): string | undefined => {
    if (allowed(path)) return ts.sys.readFile(path);
    deny(path);
    return undefined;
  };
  const record = (path: string): void => void (blocked.includes(path) || blocked.push(path));
  // Only speculative existence probes may be denied silently; a read, a listing or a source file is always recorded.
  const probe = (path: string): false => {
    if (!routineLookup.test(path.split('\\').join('/'))) record(path);
    return false;
  };
  const deny = (path: string): false => {
    record(path);
    return false;
  };
  const entries = (directory: string): { files: string[]; directories: string[] } => {
    if (allowed(directory)) return listEntries(directory);
    deny(directory);
    return { files: [], directories: [] };
  };
  const realpath = (path: string): string => (allowed(path) ? ts.sys.realpath?.(path) ?? path : path);
  const parseHost: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    readDirectory: (path, extensions, excludes, includes, depth) =>
      directoryMatcher()(path, extensions, excludes, includes, ts.sys.useCaseSensitiveFileNames, ts.sys.getCurrentDirectory(), depth, entries, realpath),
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
      host.getDirectories = (path) => (allowed(path) ? ts.sys.getDirectories(path) : (deny(path), []));
      host.getSourceFile = (path, languageVersion, onError, shouldCreate) => {
        if (allowed(path)) return original(path, languageVersion, onError, shouldCreate);
        deny(path);
        return undefined;
      };
      return host;
    },
  };
}
