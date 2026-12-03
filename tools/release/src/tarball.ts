import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readArchive } from '../../licence-check/src/tar.ts';

export function sha256Of(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function listTarballMembers(path: string): string[] {
  return readArchive(readFileSync(path))
    .members.filter((member) => !member.isDirectory)
    .map((member) => member.path)
    .sort();
}
