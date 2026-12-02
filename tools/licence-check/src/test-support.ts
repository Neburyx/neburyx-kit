import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { storeFolderName } from './installed.ts';
import { THIRD_PARTY_HEADING } from './notice.ts';

export interface FakePackage {
  readonly name: string;
  readonly version: string;
  readonly peers?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optional?: boolean;
  readonly licence?: unknown;
  readonly noLicence?: boolean;
  readonly noticeLicence?: string;
  readonly manifest?: Readonly<Record<string, unknown>>;
  readonly installed?: boolean;
  readonly installedAs?: { readonly name: string; readonly version: string };
}

export interface FakeImporter {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly specifiers?: Readonly<Record<string, string>>;
  readonly resolved?: Readonly<Record<string, string>>;
}

export interface FakeRepo {
  readonly packages: readonly FakePackage[];
  readonly importers?: Readonly<Record<string, FakeImporter>>;
  readonly notice?: string | null;
  readonly noticeEntries?: readonly string[] | 'all';
  readonly skipped?: readonly string[];
  readonly maxLength?: number;
  readonly noStore?: boolean;
  readonly modules?: string | null;
  readonly lockfile?: string | null;
  readonly licenseFile?: string | null;
  readonly exceptions?: string | null;
  readonly noticeHeaderFile?: string;
  readonly withoutManifests?: readonly string[];
  readonly storeDir?: string;
  readonly refused?: string | null;
  readonly files?: Readonly<Record<string, string>>;
  readonly lockfileExtra?: string;
  readonly extraFolders?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export const REAL_LICENSE = readFileSync(new URL('../../../LICENSE', import.meta.url), 'utf8');
export const NOTICE_HEADER = 'Neburyx Kit\nCopyright 2026 Example Author\n\nThis product includes software developed by the Neburyx Kit authors.\n';
const created: string[] = [];

export function removeFakeRepos(): void {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function keyOf(entry: FakePackage): string {
  return `${entry.name}@${entry.version}${entry.peers ?? ''}`;
}

function lockfileText(repo: FakeRepo): string {
  const importers = repo.importers ?? { '.': { devDependencies: Object.fromEntries(repo.packages.slice(0, 1).map((entry) => [entry.name, entry.version])) } };
  const importerLines = Object.entries(importers).flatMap(([path, importer]) => {
    const groups = (['dependencies', 'optionalDependencies', 'devDependencies'] as const).flatMap((group) => {
      const entries = Object.entries(importer[group] ?? {});
      if (entries.length === 0) return [];
      return [`    ${group}:`, ...entries.flatMap(([name, version]) => [`      '${name}':`, `        specifier: ${importer.specifiers !== undefined && Object.hasOwn(importer.specifiers, name) ? importer.specifiers[name] : specifierOf(version)}`, `        version: ${importer.resolved !== undefined && Object.hasOwn(importer.resolved, name) ? importer.resolved[name] : version}`])];
    });
    return groups.length > 0 ? [`  ${path}:`, ...groups] : [`  ${path}: {}`];
  });
  const packageLines = [...new Set(repo.packages.map((entry) => `${entry.name}@${entry.version}`))].flatMap((identity) => [`  '${identity}':`, '    resolution: {integrity: sha512-fake}', '']);
  const snapshotLines = repo.packages.flatMap((entry) => {
    const dependencies = Object.entries(entry.dependencies ?? {});
    const body = [...(dependencies.length > 0 ? ['    dependencies:', ...dependencies.map(([name, version]) => `      '${name}': ${version}`)] : []), ...(entry.optional === true ? ['    optional: true'] : [])];
    return body.length > 0 ? [`  '${keyOf(entry)}':`, ...body, ''] : [`  '${keyOf(entry)}': {}`, ''];
  });
  const bootstrap = ["---", "lockfileVersion: '9.0'", '', 'importers:', '', '  .:', '    configDependencies: {}', '    packageManagerDependencies:', '      pnpm:', '        specifier: 1.0.0', '        version: 1.0.0', '', 'packages:', '', "  pnpm@1.0.0:", '    resolution: {integrity: sha512-fake}', '', 'snapshots:', '', '  pnpm@1.0.0: {}', ''];
  return [...bootstrap, '---', "lockfileVersion: '9.0'", '', 'settings:', '  autoInstallPeers: true', '', 'importers:', '', ...importerLines, '', 'packages:', '', ...packageLines, 'snapshots:', '', ...snapshotLines].join('\n');
}

function write(root: string, path: string, content: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function specifierOf(version: string): string {
  return version.startsWith('link:') ? 'workspace:*' : (version.split('(')[0] ?? version);
}

function withoutPeers(group: Readonly<Record<string, string>> | undefined, specifiers: Readonly<Record<string, string>> = {}): Record<string, string> {
  return Object.fromEntries(Object.entries(group ?? {}).map(([name, version]) => [name, Object.hasOwn(specifiers, name) ? specifiers[name] : specifierOf(version)]));
}

export function createFakeRepo(repo: FakeRepo): string {
  const root = mkdtempSync(join(tmpdir(), 'kit-licence-'));
  created.push(root);
  const maxLength = repo.maxLength ?? 120;
  spawnSync('git', ['init', '-q'], { cwd: root });
  write(root, '.gitignore', 'node_modules/\n');
  write(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n  - tools/*\n');
  if (repo.lockfile !== null) write(root, 'pnpm-lock.yaml', repo.lockfile ?? `${lockfileText(repo)}${repo.lockfileExtra ?? ''}`);
  if (repo.modules !== null) {
    write(root, 'node_modules/.modules.yaml', repo.modules ?? JSON.stringify({ nodeLinker: 'isolated', virtualStoreDir: repo.storeDir ?? '.pnpm', virtualStoreDirMaxLength: maxLength, skipped: repo.skipped ?? [] }));
  }
  if (repo.noStore !== true) {
    mkdirSync(join(root, 'node_modules', repo.storeDir ?? '.pnpm'), { recursive: true });
    for (const entry of repo.packages) {
      if (entry.installed === false) continue;
      const shown = entry.installedAs ?? entry;
      const licenceField = entry.noLicence === true ? {} : { license: entry.licence ?? 'MIT' };
      const manifest = { name: shown.name, version: shown.version, ...licenceField, ...entry.manifest };
      write(root, join('node_modules', repo.storeDir ?? '.pnpm', storeFolderName(keyOf(entry), maxLength), 'node_modules', ...entry.name.split('/'), 'package.json'), JSON.stringify(manifest));
    }
    for (const [folder, manifest] of Object.entries(repo.extraFolders ?? {})) {
      write(root, join('node_modules', repo.storeDir ?? '.pnpm', folder, 'node_modules', String(manifest['name']), 'package.json'), JSON.stringify(manifest));
    }
  }
  const importers = repo.importers ?? { '.': { devDependencies: Object.fromEntries(repo.packages.slice(0, 1).map((entry) => [entry.name, entry.version])) } };
  for (const [path, importer] of Object.entries(importers)) {
    const manifestPath = path === '.' ? 'package.json' : `${path}/package.json`;
    if (repo.files?.[manifestPath] === undefined && repo.withoutManifests?.includes(path) !== true) write(root, manifestPath, JSON.stringify({ name: 'fixture', dependencies: withoutPeers(importer.dependencies, importer.specifiers), optionalDependencies: withoutPeers(importer.optionalDependencies, importer.specifiers), devDependencies: withoutPeers(importer.devDependencies, importer.specifiers) }));
  }
  for (const [path, content] of Object.entries(repo.files ?? {})) write(root, path, content);
  write(root, 'config/notice-header.txt', repo.noticeHeaderFile ?? NOTICE_HEADER);
  if (repo.refused !== null) write(root, 'config/refused-packages.txt', repo.refused ?? 'igraph\n');
  if (repo.exceptions !== undefined && repo.exceptions !== null) write(root, 'config/licence-exceptions.txt', repo.exceptions);
  if (repo.licenseFile !== null) write(root, 'LICENSE', repo.licenseFile ?? REAL_LICENSE);
  if (repo.notice !== null) {
    const entries = repo.noticeEntries === undefined || repo.noticeEntries === 'all' ? [...new Set(repo.packages.map((entry) => `${entry.name}@${entry.version} | ${entry.noticeLicence ?? (typeof entry.licence === 'string' ? entry.licence : entry.noLicence === true ? 'NONE' : 'MIT')}`))] : repo.noticeEntries;
    write(root, 'NOTICE', repo.notice ?? `${NOTICE_HEADER}\n${THIRD_PARTY_HEADING}\n\n${entries.join('\n')}\n`);
  }
  return root;
}

export interface TarMember {
  readonly name: string;
  readonly content?: string;
  readonly type?: string;
}

function field(value: string, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  buffer.write(value, 0, length, 'utf8');
  return buffer;
}

function seal(block: Buffer): Buffer {
  Buffer.from('        ').copy(block, 148);
  const sum = block.reduce((total, byte) => total + byte, 0);
  field(`${sum.toString(8).padStart(6, '0')}\0 `, 8).copy(block, 148);
  return block;
}

function header(name: string, size: number, type: string, prefix = ''): Buffer {
  const block = Buffer.alloc(512);
  field(name, 100).copy(block, 0);
  field('0000644', 8).copy(block, 100);
  field(size.toString(8).padStart(11, '0'), 12).copy(block, 124);
  field(type, 1).copy(block, 156);
  field('ustar', 6).copy(block, 257);
  field(prefix, 155).copy(block, 345);
  return seal(block);
}

function padded(content: Buffer): Buffer {
  const remainder = content.length % 512;
  return remainder === 0 ? content : Buffer.concat([content, Buffer.alloc(512 - remainder)]);
}

export interface TarOptions {
  readonly longNames?: 'pax';
  readonly paxBody?: string | readonly string[];
  readonly noEndMarker?: boolean;
  readonly trailingData?: boolean;
  readonly badChecksum?: boolean;
  readonly truncate?: boolean;
  readonly oneEndBlock?: boolean;
  readonly badSize?: boolean;
  readonly danglingLongName?: boolean;
  readonly paxRaw?: string;
  readonly gnuMagic?: boolean;
}

function paxRecord(bodies: string | readonly string[]): Buffer {
  return Buffer.concat([bodies].flat().map((body) => {
    const record = ` ${body}\n`;
    return Buffer.from(`${String(record.length + String(record.length).length)}${record}`);
  }));
}

export function makeTarball(members: readonly TarMember[], options: TarOptions = {}): Buffer {
  const parts: Buffer[] = [];
  for (const member of members) {
    const content = Buffer.from(member.content ?? '');
    if (options.paxBody !== undefined || options.longNames === 'pax' || options.paxRaw !== undefined) {
      const body = options.paxRaw === undefined ? paxRecord(options.paxBody ?? `path=${member.name}`) : Buffer.from(options.paxRaw);
      parts.push(header('PaxHeader', body.length, 'x'), padded(body));
      parts.push(header(options.paxBody === undefined ? 'short' : member.name, content.length, member.type ?? '0'), padded(content));
    } else {
      parts.push(header(member.name, content.length, member.type ?? '0'), padded(content));
    }
  }
  if (options.gnuMagic === true && parts[0] !== undefined) {
    parts[0].write('ustar  \0', 257, 'latin1');
    parts[0].write('14123456712 14123456712 ', 345, 'latin1');
    seal(parts[0]);
  }
  if (options.badChecksum === true && parts[0] !== undefined) parts[0].write('0000000\0', 148);
  if (options.badSize === true && parts[0] !== undefined) {
    parts[0].write('zzzzzzzzzzz\0', 124);
    seal(parts[0]);
  }
  if (options.danglingLongName === true) {
    const body = paxRecord('path=package/never-used.js');
    parts.push(header('PaxHeader', body.length, 'x'), padded(body));
  }
  if (options.noEndMarker !== true) parts.push(Buffer.alloc(options.oneEndBlock === true ? 512 : 1024));
  if (options.trailingData === true) parts.push(Buffer.from('trailing'));
  const tar = Buffer.concat(parts);
  return gzipSync(options.truncate === true ? tar.subarray(0, tar.length - 700) : tar);
}
