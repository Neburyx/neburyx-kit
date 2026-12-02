import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export function realTarget(path: string): string {
  let existing = path;
  const missing: string[] = [];
  while (!existsSync(existing) && dirname(existing) !== existing) {
    missing.unshift(existing.slice(dirname(existing).length + 1));
    existing = dirname(existing);
  }
  return join(realpathSync(existing), ...missing);
}

export function isInside(repoRoot: string, path: string): boolean {
  return !relative(realTarget(repoRoot), realTarget(path)).startsWith('..');
}
