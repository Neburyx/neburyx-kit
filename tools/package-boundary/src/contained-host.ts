import ts from 'typescript';
import { isInside } from './paths.ts';

export interface ContainedHost {
  readonly blocked: string[];
  readonly parseHost: ts.ParseConfigHost;
  createCompilerHost(options: ts.CompilerOptions): ts.CompilerHost;
}

export function createContainedHost(repoRoot: string): ContainedHost {
  const blocked: string[] = [];
  const allowed = (path: string): boolean => isInside(repoRoot, path);
  const readFile = (path: string): string | undefined => {
    if (allowed(path)) return ts.sys.readFile(path);
    blocked.push(path);
    return undefined;
  };
  const parseHost: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    readDirectory: (path, extensions, excludes, includes, depth) => (allowed(path) ? ts.sys.readDirectory(path, extensions, excludes, includes, depth) : []),
    fileExists: (path) => allowed(path) && ts.sys.fileExists(path),
    readFile,
  };
  return {
    blocked,
    parseHost,
    createCompilerHost(options) {
      const host = ts.createCompilerHost(options);
      const original = host.getSourceFile.bind(host);
      host.fileExists = (path) => allowed(path) && ts.sys.fileExists(path);
      host.readFile = readFile;
      host.directoryExists = (path) => allowed(path) && ts.sys.directoryExists(path);
      host.getDirectories = (path) => (allowed(path) ? ts.sys.getDirectories(path) : []);
      host.getSourceFile = (path, languageVersion, onError, shouldCreate) => {
        if (allowed(path)) return original(path, languageVersion, onError, shouldCreate);
        blocked.push(path);
        return undefined;
      };
      return host;
    },
  };
}
