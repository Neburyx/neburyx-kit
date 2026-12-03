import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { readArchive } from '../../licence-check/src/tar.ts';

export const MAX_TARBALL_BYTES = 67_108_864;

function readBounded(path: string): Buffer {
  if (statSync(path).size > MAX_TARBALL_BYTES) throw new Error('the archive is larger than the limit');
  return readFileSync(path);
}

export function sha256Of(path: string): string {
  return createHash('sha256').update(readBounded(path)).digest('hex');
}

export function listTarballMembers(path: string): string[] {
  return readArchive(readBounded(path))
    .members.filter((member) => !member.isDirectory)
    .map((member) => member.path)
    .sort();
}
