import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { exceptedNames, folderNamedAfter, NATIVE_BINARY } from './artifacts.ts';
import type { CliResult } from './cli.ts';
import { CheckCouldNotRun } from './errors.ts';
import { readExceptions } from './exceptions.ts';
import { DEFAULT_ARCHIVE_LIMITS, readArchive, type ArchiveLimits } from './tar.ts';
import { formatViolations, type Violation } from './violation.ts';

export const ARCHIVE_FLAG = '--archive';

function readBounded(path: string, limit: number): Buffer {
  if (!statSync(path).isFile()) throw new CheckCouldNotRun(`${path} is not a regular file`);
  const descriptor = openSync(path, 'r');
  try {
    if (!fstatSync(descriptor).isFile()) throw new CheckCouldNotRun(`${path} is not a file`);
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.alloc(Math.min(1024 * 1024, limit + 1 - total));
      const read = readSync(descriptor, chunk, 0, chunk.length, null);
      if (read === 0) break;
      total += read;
      if (total > limit) throw new CheckCouldNotRun(`the file is larger than the ${limit} bytes this check reads`);
      chunks.push(chunk.subarray(0, read));
    }
    return Buffer.concat(chunks);
  } finally {
    closeSync(descriptor);
  }
}

export function checkArchive(root: string, tarballPath: string, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): { sha256: string; violations: Violation[] } {
  const archive = readArchive(readBounded(tarballPath, limits.maxCompressedBytes), limits);
  const { exceptions, violations: exceptionViolations } = readExceptions(root);
  if (exceptionViolations.length > 0) throw new CheckCouldNotRun(`the exceptions file cannot be read:\n${formatViolations(exceptionViolations)}`);
  const violations: Violation[] = [];
  for (const member of archive.members) {
    for (const name of exceptedNames(exceptions)) {
      if (folderNamedAfter(member.path, name, member.isDirectory) !== undefined) violations.push({ subject: `${name}: ${member.path}`, message: 'is a member inside a folder named after an excepted package' });
    }
    if (!member.isDirectory && NATIVE_BINARY.test(member.path)) violations.push({ subject: member.path, message: 'is a native binary, which a package here never holds' });
  }
  return { sha256: archive.sha256, violations };
}

export function runArchiveCli(root: string, args: readonly string[], limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): CliResult {
  try {
    const [flag, tarball, ...rest] = args;
    if (flag !== ARCHIVE_FLAG || tarball === undefined || rest.length > 0) throw new CheckCouldNotRun(`usage: check:licences [${ARCHIVE_FLAG} <tarball>]`);
    const { sha256, violations } = checkArchive(root, tarball, limits);
    const digest = `sha256 ${sha256} ${tarball}\n`;
    if (violations.length > 0) return { code: 1, out: digest, err: `${formatViolations(violations)}\n` };
    return { code: 0, out: digest, err: '' };
  } catch (error) {
    return { code: 2, out: '', err: `licence archive check could not finish: ${error instanceof Error ? error.message : String(error)}\n` };
  }
}
