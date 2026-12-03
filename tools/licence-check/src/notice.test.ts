import { existsSync, readdirSync, readFileSync, symlinkSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.ts';
import { THIRD_PARTY_HEADING } from './notice.ts';
import { createFakeRepo, NOTICE_HEADER, removeFakeRepos, type FakePackage } from './test-support.ts';
import { parseRecords, runUpdate } from './update.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const alpha: FakePackage = { name: 'alpha', version: '1.0.0', dependencies: { beta: '2.0.0' } };
const beta: FakePackage = { name: 'beta', version: '2.0.0', licence: 'ISC' };
const native: FakePackage = { name: 'native', version: '1.0.0', optional: true, installed: false };
const section = (...entries: string[]): string => `${NOTICE_HEADER}\n${THIRD_PARTY_HEADING}\n\n${entries.join('\n')}\n`;
const readNotice = (root: string): string => readFileSync(join(root, 'NOTICE'), 'utf8');

describe('NOTICE against the tree', () => {
  it('exits 1 naming an entry whose package is not in the tree', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC', 'gone@1.0.0 | MIT') }));
    expect(result.err).toContain('gone@1.0.0: is listed in NOTICE but is not in the resolved tree');
  });

  it('exits 1 naming an entry whose version is not the tree version', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: section('alpha@1.0.0 | MIT', 'beta@2.0.1 | ISC') }));
    expect(result.err).toContain('beta@2.0.1: is listed in NOTICE but is not in the resolved tree');
    expect(result.err).toContain('beta@2.0.0: is in the resolved tree but has no entry in NOTICE');
  });

  it('exits 1 naming a duplicate entry', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: section('alpha@1.0.0 | MIT', 'alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC') }));
    expect(result.err).toContain('alpha@1.0.0: appears more than once in NOTICE');
    expect(result.code).toBe(1);
  });

  it('exits 1 naming an installed package whose licence differs from its entry, with both values', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: section('alpha@1.0.0 | MIT', 'beta@2.0.0 | MIT') }));
    expect(result.err).toContain('beta@2.0.0: NOTICE says MIT but the installed package declares ISC');
  });

  it('judges a skipped package by its entry without comparing it', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'], notice: section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC', 'native@1.0.0 | Apache-2.0') }));
    expect(result.code).toBe(0);
  });

  it('exits 1 naming a line that is not a package entry', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: section('alpha@1.0.0 | MIT', 'beta 2.0.0 MIT', 'beta@2.0.0 | ISC') }));
    expect(result.err).toContain('NOTICE line 9: is not a package entry');
  });

  it('exits 1 naming a changed copyright holder or year, judged against config/notice-header.txt', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC').replace('Example Author', 'Someone Else') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('NOTICE line 2: the copyright line was changed from config/notice-header.txt');
  });

  it('exits 2 when the header file is missing', () => {
    const root = createFakeRepo({ packages: [alpha, beta] });
    rmSync(join(root, 'config/notice-header.txt'));
    expect(runCli(root).code).toBe(2);
  });

  it.each([
    ['the product name', NOTICE_HEADER.replace('Neburyx Kit\n', 'Other Kit\n'), 'NOTICE line 1'],
    ['the copyright line', NOTICE_HEADER.replace('Copyright 2026 Example Author', 'Copyleft'), 'NOTICE line 2'],
    ['the developed-by line', NOTICE_HEADER.replace('authors', 'people'), 'NOTICE line 4'],
    ['an extra header line', `${NOTICE_HEADER}Extra\n`, 'NOTICE line 5'],
  ])('exits 1 naming a changed header: %s', (_name, header, subject) => {
    const result = runCli(createFakeRepo({ packages: [alpha, beta], notice: `${header}\n${THIRD_PARTY_HEADING}\n\nalpha@1.0.0 | MIT\nbeta@2.0.0 | ISC\n` }));
    expect(result.code).toBe(1);
    expect(result.err).toContain(subject);
  });
});

describe('two platforms reading the same NOTICE', () => {
  const native = (installed: boolean, licence: string): FakePackage => ({ name: 'native', version: '1.0.0', optional: true, installed, licence });
  const repo = (installed: boolean, licence: string) => ({ packages: [alpha, beta, native(installed, licence)], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: installed ? [] : ['native@1.0.0'], notice: section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC', 'native@1.0.0 | MIT') });

  it('judges the skipped package by its NOTICE entry where it is skipped', () => {
    expect(runCli(createFakeRepo(repo(false, 'MIT'))).code).toBe(0);
  });

  it('compares the entry with the installed manifest where the package is installed, and refuses a difference', () => {
    expect(runCli(createFakeRepo(repo(true, 'MIT'))).code).toBe(0);
    const result = runCli(createFakeRepo(repo(true, 'GPL-3.0-only')));
    expect(result.code).toBe(1);
    expect(result.err).toContain('native@1.0.0: NOTICE says MIT but the installed package declares GPL-3.0-only');
  });
});

describe('the update command', () => {
  it('writes only the third-party section, sorted, with the header byte for byte, and a second run changes nothing', () => {
    const root = createFakeRepo({ packages: [beta, alpha], notice: section('zzz@9.9.9 | MIT') });
    expect(runUpdate(root, []).code).toBe(0);
    const once = readNotice(root);
    expect(once).toBe(section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC'));
    expect(runUpdate(root, []).code).toBe(0);
    expect(readNotice(root)).toBe(once);
  });

  it('keeps the header byte for byte, trailing spaces and a missing final newline included', () => {
    const header = 'Neburyx Kit \nCopyright 2026 Example Author\n\nThis product includes software developed by the Neburyx Kit authors.  ';
    const root = createFakeRepo({ packages: [alpha, beta], notice: header, noticeHeaderFile: header });
    expect(runUpdate(root, []).code).toBe(0);
    expect(readNotice(root).startsWith(`${header}\n\n${THIRD_PARTY_HEADING}\n`)).toBe(true);
  });

  it('creates the section when it is absent and keeps the header', () => {
    const root = createFakeRepo({ packages: [alpha, beta], notice: NOTICE_HEADER });
    expect(runUpdate(root, []).code).toBe(0);
    expect(readNotice(root)).toBe(section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC'));
  });

  it('keeps the entry of a skipped package already in NOTICE', () => {
    const root = createFakeRepo({ packages: [alpha, beta, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'], notice: section('native@1.0.0 | BSD-2-Clause') });
    expect(runUpdate(root, []).code).toBe(0);
    expect(readNotice(root)).toContain('native@1.0.0 | BSD-2-Clause');
  });

  it('exits 2 naming a skipped package that has no entry and no record, and writes nothing', () => {
    const root = createFakeRepo({ packages: [alpha, beta, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'], notice: NOTICE_HEADER });
    const result = runUpdate(root, []);
    expect(result.code).toBe(2);
    expect(result.err).toContain('native@1.0.0');
    expect(readNotice(root)).toBe(NOTICE_HEADER);
  });

  it('takes the licence of a skipped package from --record, and a record replaces a stale entry', () => {
    const root = createFakeRepo({ packages: [alpha, beta, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'], notice: section('native@1.0.0 | GPL-3.0-only') });
    expect(runUpdate(root, ['--record', 'native@1.0.0=MIT']).code).toBe(0);
    expect(readNotice(root)).toContain('native@1.0.0 | MIT');
    expect(readNotice(root)).not.toContain('GPL');
  });

  it.each([
    ['a malformed record', ['--record', 'native=MIT']],
    ['a record with an empty licence', ['--record', 'native@1.0.0=']],
    ['a record with a malformed expression', ['--record', 'native@1.0.0=MIT AND']],
    ['a record with an unknown identifier', ['--record', 'native@1.0.0=Made-Up-1.0']],
    ['a record whose licence holds a separator', ['--record', 'native@1.0.0=MIT | GPL']],
    ['a record whose licence holds a line break', ['--record', 'native@1.0.0=MIT\nGPL']],
    ['a flag it does not know', ['--force', 'native@1.0.0=MIT']],
    ['a repeated record', ['--record', 'native@1.0.0=MIT', '--record', 'native@1.0.0=MIT']],
    ['conflicting records', ['--record', 'native@1.0.0=MIT', '--record', 'native@1.0.0=ISC']],
    ['a record for an installed package', ['--record', 'native@1.0.0=MIT', '--record', 'alpha@1.0.0=MIT']],
    ['a record for a package not in the tree', ['--record', 'native@1.0.0=MIT', '--record', 'ghost@1.0.0=MIT']],
  ])('exits 2 and writes nothing for %s', (_name, args) => {
    const root = createFakeRepo({ packages: [alpha, beta, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'], notice: NOTICE_HEADER });
    expect(runUpdate(root, args).code).toBe(2);
    expect(readNotice(root)).toBe(NOTICE_HEADER);
  });

  it('exits 2 and writes nothing when the install does not match the lockfile', () => {
    const root = createFakeRepo({ packages: [alpha, { ...beta, installed: false }], notice: NOTICE_HEADER });
    expect(runUpdate(root, []).code).toBe(2);
    expect(readNotice(root)).toBe(NOTICE_HEADER);
  });

  it('exits 2 and writes nothing over a malformed third-party section', () => {
    const malformed = section('alpha@1.0.0 | MIT', 'beta nonsense');
    const root = createFakeRepo({ packages: [alpha, beta], notice: malformed });
    expect(runUpdate(root, []).code).toBe(2);
    expect(readNotice(root)).toBe(malformed);
  });

  it('refuses to write through a NOTICE that is a symbolic link, and leaves the target and the folder untouched', () => {
    const root = createFakeRepo({ packages: [alpha, beta] });
    const target = join(root, 'real-notice');
    writeFileSync(target, NOTICE_HEADER);
    rmSync(join(root, 'NOTICE'));
    symlinkSync(target, join(root, 'NOTICE'));
    const before = readdirSync(root).sort();
    const result = runUpdate(root, []);
    expect(result.code).toBe(2);
    expect(result.err).toContain('symbolic link');
    expect(readFileSync(target, 'utf8')).toBe(NOTICE_HEADER);
    expect(readdirSync(root).sort()).toEqual(before);
  });

  it('exits 2 and writes nothing when the NOTICE header differs from config/notice-header.txt', () => {
    const changed = section('alpha@1.0.0 | MIT').replace('Example Author', 'Someone Else');
    const root = createFakeRepo({ packages: [alpha, beta], notice: changed });
    const result = runUpdate(root, []);
    expect(result.code).toBe(2);
    expect(result.err).toContain('does not match config/notice-header.txt');
    expect(readNotice(root)).toBe(changed);
  });

  it('does not delete a temporary file it did not create', () => {
    const root = createFakeRepo({ packages: [alpha, beta], notice: NOTICE_HEADER });
    const stray = join(root, `NOTICE.${process.pid}.tmp`);
    writeFileSync(stray, 'someone else');
    expect(runUpdate(root, []).code).toBe(2);
    expect(readFileSync(stray, 'utf8')).toBe('someone else');
    expect(readNotice(root)).toBe(NOTICE_HEADER);
  });

  it('removes the temporary file and leaves NOTICE as it was when a write stops part way', () => {
    const root = createFakeRepo({ packages: [alpha, beta], notice: NOTICE_HEADER });
    const result = runUpdate(root, [], {
      write: (descriptor, bytes, offset) => {
        writeSync(descriptor, bytes.subarray(offset, offset + 10));
        throw new Error('disk full');
      },
    });
    expect(result.code).toBe(2);
    expect(result.err).toContain('disk full');
    expect(readNotice(root)).toBe(NOTICE_HEADER);
    expect(readdirSync(root).filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps writing until every byte is out when the writer returns short counts', () => {
    const root = createFakeRepo({ packages: [alpha, beta], notice: NOTICE_HEADER });
    const result = runUpdate(root, [], { write: (descriptor, bytes, offset) => writeSync(descriptor, bytes.subarray(offset, offset + 7)) });
    expect(result.code).toBe(0);
    expect(readNotice(root)).toBe(section('alpha@1.0.0 | MIT', 'beta@2.0.0 | ISC'));
  });

  it('exits 2 and leaves NOTICE as it was when the writer makes no progress', () => {
    const root = createFakeRepo({ packages: [alpha, beta], notice: NOTICE_HEADER });
    const result = runUpdate(root, [], { write: () => 0 });
    expect(result.code).toBe(2);
    expect(readNotice(root)).toBe(NOTICE_HEADER);
    expect(readdirSync(root).filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
  });

  it('exits 2 and writes nothing for an installed licence that cannot be one NOTICE line', () => {
    const root = createFakeRepo({ packages: [alpha, { ...beta, licence: 'MIT\nGPL-3.0-only' }], notice: NOTICE_HEADER });
    const result = runUpdate(root, []);
    expect(result.code).toBe(2);
    expect(result.err).toContain('cannot be written as one NOTICE line');
    expect(readNotice(root)).toBe(NOTICE_HEADER);
  });

  it('leaves no temporary file behind after a successful write', () => {
    const root = createFakeRepo({ packages: [alpha, beta], notice: NOTICE_HEADER });
    runUpdate(root, []);
    expect(readdirSync(root).filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
    expect(existsSync(join(root, 'NOTICE'))).toBe(true);
  });

  it('exits 2 when NOTICE is missing', () => {
    expect(runUpdate(createFakeRepo({ packages: [alpha, beta], notice: null }), []).code).toBe(2);
  });

  it('parses records into a map', () => {
    expect(parseRecords(['--record', '@scope/pkg@1.2.3=(MIT OR Apache-2.0)'])).toEqual(new Map([['@scope/pkg@1.2.3', '(MIT OR Apache-2.0)']]));
  });
});
