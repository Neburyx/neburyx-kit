import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { CheckCouldNotRun } from './errors.ts';

export function resolveInside(root: string, path: string): string | undefined {
  const file = join(root, path);
  let real: string;
  try {
    real = realpathSync(file);
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return undefined;
    throw error;
  }
  const fromRoot = relative(realpathSync(root), real);
  if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) throw new CheckCouldNotRun(`${path} resolves outside the checkout, which the check does not follow`);
  return real;
}

export function readInside(root: string, path: string): string | undefined {
  const real = resolveInside(root, path);
  return real === undefined ? undefined : readRegular(real, path, 'utf8');
}

export function readInsideBuffer(root: string, path: string): Buffer | undefined {
  const real = resolveInside(root, path);
  return real === undefined ? undefined : readRegular(real, path);
}

function readRegular(real: string, path: string): Buffer;
function readRegular(real: string, path: string, encoding: 'utf8'): string;
function readRegular(real: string, path: string, encoding?: 'utf8'): Buffer | string {
  if (!statSync(real).isFile()) throw new CheckCouldNotRun(`${path} is not a regular file`);
  return encoding === undefined ? readFileSync(real) : readFileSync(real, encoding);
}
