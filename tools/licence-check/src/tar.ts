import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { CheckCouldNotRun } from './errors.ts';

const BLOCK = 512;
const NAME_LENGTH = 100;
const PREFIX_OFFSET = 345;
const PREFIX_LENGTH = 155;
const SIZE_OFFSET = 124;
const SIZE_LENGTH = 12;
const CHECKSUM_OFFSET = 148;
const CHECKSUM_LENGTH = 8;
const TYPE_OFFSET = 156;
const MAGIC_OFFSET = 257;
const SPACE = 0x20;
const OCTAL = /^[0-7]+$/;
const END_MARKER_BLOCKS = 2;
const MEMBER_TYPES = new Set(['0', '', '1', '2', '5']);
const PAX_KEYS = new Set(['path', 'linkpath', 'mtime', 'atime', 'ctime', 'uid', 'gid', 'uname', 'gname', 'comment']);

export interface ArchiveLimits {
  readonly maxCompressedBytes: number;
  readonly maxExpandedBytes: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = { maxCompressedBytes: 128 * 1024 * 1024, maxExpandedBytes: 1024 * 1024 * 1024 };

export interface ArchiveMember {
  readonly path: string;
  readonly isDirectory: boolean;
}

export interface Archive {
  readonly sha256: string;
  readonly members: readonly ArchiveMember[];
}

function text(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

function checksumMatches(header: Buffer): boolean {
  let sum = 0;
  header.forEach((byte, index) => {
    sum += index >= CHECKSUM_OFFSET && index < CHECKSUM_OFFSET + CHECKSUM_LENGTH ? SPACE : byte;
  });
  const recorded = text(header, CHECKSUM_OFFSET, CHECKSUM_LENGTH).trim();
  return OCTAL.test(recorded) && Number.parseInt(recorded, 8) === sum;
}

function paxRecords(data: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let position = 0;
  while (position < data.length) {
    const space = data.indexOf(SPACE, position);
    const lengthText = space === -1 ? '' : data.subarray(position, space).toString('utf8');
    const length = /^[1-9][0-9]*$/.test(lengthText) ? Number(lengthText) : Number.NaN;
    if (!Number.isInteger(length) || length <= space - position + 1 || position + length > data.length || data[position + length - 1] !== 0x0a) throw new CheckCouldNotRun('the tar archive has an extended header this check cannot read');
    const record = data.subarray(space + 1, position + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    const key = equals === -1 ? '' : record.slice(0, equals);
    if (!PAX_KEYS.has(key) && !key.startsWith('SCHILY.') && !key.startsWith('LIBARCHIVE.')) throw new CheckCouldNotRun(`the tar archive has an extended header key this check does not handle: ${key}`);
    if (records.has(key)) throw new CheckCouldNotRun(`the tar archive repeats the extended header key ${key}`);
    records.set(key, record.slice(equals + 1));
    position += length;
  }
  return records;
}

function expand(bytes: Buffer, limits: ArchiveLimits): Buffer {
  if (bytes.length > limits.maxCompressedBytes) throw new CheckCouldNotRun(`the file is larger than the ${limits.maxCompressedBytes} bytes this check reads`);
  try {
    return gunzipSync(bytes, { maxOutputLength: limits.maxExpandedBytes });
  } catch (error) {
    if (error instanceof RangeError) throw new CheckCouldNotRun(`the tarball expands past ${limits.maxExpandedBytes} bytes, which this check does not read`);
    throw new CheckCouldNotRun('the file is not a gzip-compressed tarball');
  }
}

function takePath(pending: string | undefined, path: string | undefined): string {
  if (pending !== undefined || path === undefined || path === '') throw new CheckCouldNotRun('the tar archive has a long-name header that is empty or follows another one');
  return path;
}

export function readArchive(bytes: Buffer, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Archive {
  const tar = expand(bytes, limits);
  const members: ArchiveMember[] = [];
  let position = 0;
  let pendingPath: string | undefined;
  let ended = false;
  while (position + BLOCK <= tar.length) {
    const header = tar.subarray(position, position + BLOCK);
    if (header.every((byte) => byte === 0)) {
      const rest = tar.subarray(position);
      if (rest.length < END_MARKER_BLOCKS * BLOCK) throw new CheckCouldNotRun('the tar archive ends with one empty block, and two are required');
      if (!rest.every((byte) => byte === 0)) throw new CheckCouldNotRun('the tar archive has data after its end marker');
      ended = true;
      break;
    }
    const magic = header.subarray(MAGIC_OFFSET, MAGIC_OFFSET + 6).toString('latin1');
    if ((magic !== 'ustar\0' && magic !== 'ustar ') || !checksumMatches(header)) throw new CheckCouldNotRun('the file is not a tar archive this check reads (a header is not valid)');
    const sizeField = text(header, SIZE_OFFSET, SIZE_LENGTH).trim();
    if (!OCTAL.test(sizeField)) throw new CheckCouldNotRun('the tar archive has a member size this check cannot read');
    const size = Number.parseInt(sizeField, 8);
    if (position + BLOCK + size > tar.length) throw new CheckCouldNotRun('the tar archive is truncated');
    const type = text(header, TYPE_OFFSET, 1);
    const data = tar.subarray(position + BLOCK, position + BLOCK + size);
    const prefix = magic === 'ustar\0' ? text(header, PREFIX_OFFSET, PREFIX_LENGTH) : '';
    const name = text(header, 0, NAME_LENGTH);
    position += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'x' || type === 'g') {
      const records = paxRecords(data);
      if (type === 'x' && records.has('path')) pendingPath = takePath(pendingPath, records.get('path'));
      else if (records.has('path')) throw new CheckCouldNotRun('the tar archive has a global extended header that sets a path');
      continue;
    }
    if (type === 'L') {
      pendingPath = takePath(pendingPath, text(data, 0, data.length));
      continue;
    }
    if (!MEMBER_TYPES.has(type)) throw new CheckCouldNotRun(`the tar archive has a member of type ${type}, which this check does not read`);
    const memberPath = pendingPath ?? (prefix === '' ? name : `${prefix}/${name}`);
    if (memberPath === '') throw new CheckCouldNotRun('the tar archive has a member with an empty name');
    if (type === '5' && size > 0) throw new CheckCouldNotRun('the tar archive has a directory member that carries data, which readers treat differently');
    members.push({ path: memberPath, isDirectory: type === '5' });
    pendingPath = undefined;
  }
  if (pendingPath !== undefined) throw new CheckCouldNotRun('the tar archive ends with a long-name header that no member uses');
  if (!ended) throw new CheckCouldNotRun('the tar archive has no end marker, so it may be cut short');
  if (members.length === 0) throw new CheckCouldNotRun('the tar archive holds no member');
  return { sha256: createHash('sha256').update(bytes).digest('hex'), members };
}
