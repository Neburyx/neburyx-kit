import { closeSync, lstatSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { LOCKFILE } from './check.ts';
import { readInside } from './contained.ts';
import type { CliResult } from './cli.ts';
import { CheckCouldNotRun } from './errors.ts';
import { readInstalledTree } from './installed.ts';
import { parseLockfile } from './lockfile.ts';
import { readWorkspaceManifests } from './pins.ts';
import { checkHeader, formatNotice, HEADER_FILE, MISSING_LICENCE, NOTICE_FILE, parseNotice, type NoticeEntry } from './notice.ts';
import { evaluateLicence } from './spdx.ts';
import { formatViolations } from './violation.ts';

const RECORD_FLAG = '--record';
const RECORD = /^(@?[^@\s=]+(?:\/[^@\s=]+)?@[^\s=]+)=([^|\r\n]*)$/;

export function parseRecords(args: readonly string[]): Map<string, string> {
  const records = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const value = args[index + 1];
    const match = args[index] === RECORD_FLAG && value !== undefined ? RECORD.exec(value) : null;
    if (match?.[1] === undefined || match[2] === undefined || match[2].trim() === '') throw new CheckCouldNotRun(`the argument ${args[index] ?? ''} ${value ?? ''} is not --record name@version=LICENCE`.replace('  ', ' '));
    if (records.has(match[1])) throw new CheckCouldNotRun(`${match[1]} is given more than once with --record`);
    const licence = match[2].trim();
    if (evaluateLicence(licence).verdict === 'invalid') throw new CheckCouldNotRun(`the licence ${licence} given for ${match[1]} is not a licence expression the allowed list reads`);
    records.set(match[1], licence);
  }
  return records;
}

function plan(root: string, records: ReadonlyMap<string, string>): { header: string; entries: NoticeEntry[] } {
  const lockfileText = readInside(root, LOCKFILE);
  if (lockfileText === undefined) throw new CheckCouldNotRun(`${LOCKFILE} is missing`);
  const lock = parseLockfile(lockfileText);
  const tree = readInstalledTree(root, lock, readWorkspaceManifests(root).map((manifest) => manifest.folder));
  if (tree.violations.length > 0) throw new CheckCouldNotRun(`the install does not match the lockfile, so NOTICE is not written:\n${formatViolations(tree.violations)}`);
  const text = readInside(root, NOTICE_FILE);
  if (text === undefined) throw new CheckCouldNotRun(`${NOTICE_FILE} is missing, and its header lines cannot be made up`);
  if (lstatSync(join(root, NOTICE_FILE)).isSymbolicLink()) throw new CheckCouldNotRun(`${NOTICE_FILE} is a symbolic link, which the update does not write through`);
  const existing = parseNotice(text);
  if (existing.violations.length > 0) throw new CheckCouldNotRun(`NOTICE is not written over a third-party section that is malformed:\n${formatViolations(existing.violations)}`);
  const expectedHeader = readInside(root, HEADER_FILE);
  if (expectedHeader === undefined) throw new CheckCouldNotRun(`${HEADER_FILE} is missing`);
  const headerViolations = checkHeader(existing.header, expectedHeader);
  if (headerViolations.length > 0) throw new CheckCouldNotRun(`the header of NOTICE does not match ${HEADER_FILE}, so NOTICE is not written:\n${formatViolations(headerViolations)}`);
  const recorded = new Map(existing.entries.map((entry) => [entry.identity, entry.licence]));
  for (const identity of records.keys()) {
    if (!lock.packages.has(identity)) throw new CheckCouldNotRun(`--record ${identity} is not in the resolved tree`);
    if (tree.installed.has(identity)) throw new CheckCouldNotRun(`--record ${identity} is installed here, so its licence is read from the package`);
  }
  const entries: NoticeEntry[] = [];
  const unknown: string[] = [];
  for (const identity of lock.packages.keys()) {
    const instances = tree.installed.get(identity);
    const licences = new Set((instances ?? []).map((instance) => instance.licence ?? MISSING_LICENCE));
    if (licences.size > 1) throw new CheckCouldNotRun(`${identity} has installed copies that declare different licences`);
    const licence = [...licences][0] ?? records.get(identity) ?? recorded.get(identity);
    if (licence !== undefined && /[\r\n]/.test(licence)) throw new CheckCouldNotRun(`${identity} declares a licence that cannot be written as one NOTICE line`);
    if (licence === undefined) unknown.push(identity);
    else entries.push({ identity, licence });
  }
  if (unknown.length > 0) throw new CheckCouldNotRun(`not installed here and not in NOTICE, so give each with --record name@version=LICENCE: ${unknown.join(', ')}`);
  return { header: existing.header, entries };
}

export interface UpdateOperations {
  readonly write: (descriptor: number, bytes: Buffer, offset: number) => number;
}

const DEFAULT_OPERATIONS: UpdateOperations = { write: (descriptor, bytes, offset) => writeSync(descriptor, bytes, offset) };

function replaceFile(path: string, content: string, operations: UpdateOperations): void {
  const temporary = `${path}.${process.pid}.tmp`;
  const descriptor = openSync(temporary, 'wx');
  try {
    try {
      const bytes = Buffer.from(content);
      let offset = 0;
      while (offset < bytes.length) {
        const written = operations.write(descriptor, bytes, offset);
        if (written <= 0) throw new CheckCouldNotRun('NOTICE could not be written in full');
        offset += written;
      }
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function runUpdate(root: string, args: readonly string[], operations: UpdateOperations = DEFAULT_OPERATIONS): CliResult {
  try {
    const { header, entries } = plan(root, parseRecords(args));
    replaceFile(join(root, NOTICE_FILE), formatNotice(header, entries), operations);
    return { code: 0, out: `NOTICE lists ${entries.length} packages\n`, err: '' };
  } catch (error) {
    return { code: 2, out: '', err: `licence update could not finish: ${error instanceof Error ? error.message : String(error)}\n` };
  }
}
