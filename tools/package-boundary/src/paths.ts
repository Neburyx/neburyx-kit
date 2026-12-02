import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

export function realTarget(path: string): string {
  let existing = path;
  const missing: string[] = [];
  while (!existsSync(existing) && dirname(existing) !== existing) {
    missing.unshift(existing.slice(dirname(existing).length + 1));
    existing = dirname(existing);
  }
  return join(realpathSync(existing), ...missing);
}

// Component-aware: a name that merely begins with two dots stays inside; a different volume (an absolute result) is outside.
export function isOutside(relativePath: string): boolean {
  return relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath);
}

export function isInside(repoRoot: string, path: string): boolean {
  return !isOutside(relative(realTarget(repoRoot), realTarget(path)));
}

export function isAncestorOrSame(ancestor: string, path: string): boolean {
  return !isOutside(relative(ancestor, path));
}
