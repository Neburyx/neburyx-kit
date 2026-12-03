import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runArchiveCli } from './archive.ts';
import { runCli } from './cli.ts';
import { readArchive } from './tar.ts';
import { createFakeRepo, makeTarball, removeFakeRepos, type FakeRepo, type TarOptions } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const EXCEPTION = 'subject@1.0.0 | MPL-2.0 | approved 2026-12-02 | a reason\n';
const base: FakeRepo = { packages: [{ name: 'subject', version: '1.0.0', licence: 'MPL-2.0' }], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, exceptions: EXCEPTION };
const scoped: FakeRepo = { packages: [{ name: '@scope/subject', version: '1.0.0', licence: 'MPL-2.0' }], importers: { '.': { devDependencies: { '@scope/subject': '1.0.0' } } }, exceptions: '@scope/subject@1.0.0 | MPL-2.0 | approved 2026-12-02 | a reason\n' };
const withFiles = (repo: FakeRepo, files: Record<string, string>): FakeRepo => ({ ...repo, files });

describe('a vendored copy of an excepted package', () => {
  it('exits 1 naming the package and the folder for a copy in the repo', () => {
    const result = runCli(createFakeRepo(withFiles(base, { 'vendor/subject/index.js': 'x', 'vendor/subject/lib/more.js': 'y' })));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject: vendor/subject/index.js: has a copy in the repo (and 1 more) (vendored)');
    expect(result.err.match(/vendored/g)).toHaveLength(1);
  });

  it('exits 1 for a copy of a scoped package', () => {
    const result = runCli(createFakeRepo(withFiles(scoped, { 'third_party/@scope/subject/index.js': 'x' })));
    expect(result.err).toContain('@scope/subject: third_party/@scope/subject/index.js: has a copy in the repo (vendored)');
  });

  it('flags a copy that is tracked by git as well as one that is not', () => {
    const root = createFakeRepo(withFiles(base, { 'vendor/subject/index.js': 'x' }));
    spawnSync('git', ['add', '-A'], { cwd: root });
    expect(runCli(root).err).toContain('vendor/subject/index.js: has a copy in the repo');
  });

  it('does not look in a folder that git ignores, such as a build folder', () => {
    const result = runCli(createFakeRepo(withFiles(base, { '.gitignore': 'node_modules/\ndist/\n', 'dist/subject/index.js': 'x' })));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it('exits 2 when the checkout is not a git checkout', () => {
    const root = createFakeRepo(base);
    rmSync(join(root, '.git'), { recursive: true });
    expect(runCli(root).code).toBe(2);
  });

  it('does not flag a tracked file that was deleted from the worktree', () => {
    const root = createFakeRepo(withFiles(base, { 'vendor/subject/index.js': 'x' }));
    spawnSync('git', ['add', '-A'], { cwd: root });
    rmSync(join(root, 'vendor'), { recursive: true });
    expect(runCli(root).code).toBe(0);
  });

  it.skipIf(process.getuid?.() === 0)('exits 2 when a listed file cannot be inspected', () => {
    const root = createFakeRepo(withFiles(base, { 'locked/file.txt': 'x' }));
    spawnSync('git', ['add', '-A'], { cwd: root });
    chmodSync(join(root, 'locked'), 0o000);
    const result = runCli(root);
    chmodSync(join(root, 'locked'), 0o755);
    expect(result.code).toBe(2);
  });

  it('treats a tracked file whose parent folder was replaced by a file as absent', () => {
    const root = createFakeRepo(withFiles(base, { 'dir/x.txt': 'x' }));
    spawnSync('git', ['add', '-A'], { cwd: root });
    rmSync(join(root, 'dir'), { recursive: true });
    writeFileSync(join(root, 'dir'), 'now a file');
    expect(runCli(root).code).toBe(0);
  });

  it('does not flag a file whose own name equals the package name', () => {
    expect(runCli(createFakeRepo(withFiles(base, { 'subject': 'x', 'docs/subject': 'y' }))).code).toBe(0);
  });

  it('does not flag a file that only mentions the name', () => {
    expect(runCli(createFakeRepo(withFiles(base, { 'docs/subject-notes.md': 'x', 'src/subject.ts': 'y' }))).code).toBe(0);
  });
});

describe('a modified or bundled excepted package', () => {
  it.each([
    ['patchedDependencies in package.json', { 'package.json': JSON.stringify({ pnpm: { patchedDependencies: { 'subject@1.0.0': 'patches/a.patch' } } }) }, 'patchedDependencies of package.json as subject@1.0.0 (modified)'],
    ['overrides in package.json', { 'package.json': JSON.stringify({ pnpm: { overrides: { subject: '1.0.0' } } }) }, 'overrides of package.json as subject (modified)'],
    ['overrides in pnpm-workspace.yaml', { 'pnpm-workspace.yaml': 'packages:\n  - tools/*\noverrides:\n  subject: 1.0.0\n' }, 'overrides of pnpm-workspace.yaml as subject (modified)'],
    ['a patch file', { 'patches/subject@1.0.0.patch': 'diff' }, 'is patched by a patch file (modified)'],
    ['bundledDependencies', { 'package.json': JSON.stringify({ bundledDependencies: ['subject'] }) }, 'is bundled by package.json'],
    ['a files entry', { 'package.json': JSON.stringify({ files: ['node_modules/subject/**'] }) }, 'is named in the files of package.json as node_modules/subject/**'],
  ])('exits 1 for %s', (_name, files, message) => {
    const result = runCli(createFakeRepo(withFiles(base, files)));
    expect(result.code).toBe(1);
    expect(result.err).toContain(message);
  });

  it.each([
    ['a parent-qualified override selector', { pnpm: { overrides: { 'host>subject': '1.0.0' } } }, 'overrides of package.json as host>subject (modified)'],
    ['a versioned patch selector', { pnpm: { patchedDependencies: { 'subject@1.0.0': 'patches/a.patch' } } }, 'patchedDependencies of package.json as subject@1.0.0 (modified)'],
    ['a selector with a range operator', { pnpm: { overrides: { 'subject@>=1.0.0': '1.0.0' } } }, 'overrides of package.json as subject@>=1.0.0 (modified)'],
    ['a range with a spaced comparator', { pnpm: { overrides: { 'subject@>=1.0.0 >1.1.0': '1.0.0' } } }, 'as subject@>=1.0.0 >1.1.0 (modified)'],
    ['a range that starts with a space', { pnpm: { overrides: { 'subject@ >1.0.0': '1.0.0' } } }, 'as subject@ >1.0.0 (modified)'],
    ['a parent with a range operator', { pnpm: { overrides: { 'parent@>=1.0.0>subject': '1.0.0' } } }, 'as parent@>=1.0.0>subject (modified)'],
    ['a chain of parents', { pnpm: { overrides: { 'a>b@1>subject': '1.0.0' } } }, 'as a>b@1>subject (modified)'],
    ['a parent and child range selector', { pnpm: { overrides: { 'host@1>subject@^1.0.0': '1.0.0' } } }, 'as host@1>subject@^1.0.0 (modified)'],
    ['boolean bundling of a declared dependency', { dependencies: { subject: '1.0.0' }, bundleDependencies: true }, 'is bundled by package.json'],
  ])('exits 1 for %s', (_name, fields, message) => {
    const result = runCli(createFakeRepo(withFiles(base, { 'package.json': JSON.stringify({ devDependencies: { subject: '1.0.0' }, ...fields }) })));
    expect(result.err).toContain(message);
  });

  it.each([['patches/other-subject.patch'], ['patches/subjects.patch'], ['patches/subject-extra@1.0.0.patch']])('does not take %s for a patch of the excepted package', (path) => {
    expect(runCli(createFakeRepo(withFiles(base, { [path]: 'diff' }))).code).toBe(0);
  });

  it.each([['patches/subject.patch'], ['patches/subject@1.0.0.patch'], ['patches/subject@>=1.0.0.diff']])('takes %s for a patch of the excepted package', (path) => {
    expect(runCli(createFakeRepo(withFiles(base, { [path]: 'diff' }))).err).toContain('is patched by a patch file (modified)');
  });

  it('takes a scoped patch name written with a double underscore', () => {
    expect(runCli(createFakeRepo(withFiles(scoped, { 'patches/@scope__subject@1.0.0.patch': 'diff' }))).err).toContain('is patched by a patch file (modified)');
  });

  it('exits 2 when a tracked path now sits under a symbolic link that leaves the checkout', () => {
    const root = createFakeRepo(withFiles(base, { 'vendor/x.js': 'x' }));
    spawnSync('git', ['add', '-A'], { cwd: root });
    const outside = createFakeRepo(withFiles(base, { 'x.js': 'y' }));
    rmSync(join(root, 'vendor'), { recursive: true });
    symlinkSync(outside, join(root, 'vendor'));
    const result = runCli(root);
    expect(result.code).toBe(2);
    expect(result.err).toContain('resolves outside the checkout');
  });

  it('exits 1 for an override in the lockfile', () => {
    const result = runCli(createFakeRepo({ ...base, lockfileExtra: '\noverrides:\n  subject: 1.0.0\n' }));
    expect(result.err).toContain('subject: is in the lockfile overrides or patchedDependencies as subject (modified)');
  });

  it('exits 1 for a bundled dependency declared by a workspace package other than the root', () => {
    const result = runCli(createFakeRepo({ ...base, importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/member': {} }, files: { 'packages/member/package.json': JSON.stringify({ bundleDependencies: ['subject'] }) } }));
    expect(result.err).toContain('subject: is bundled by packages/member/package.json');
  });

  it('accepts an unrelated override and an unrelated patch', () => {
    const result = runCli(createFakeRepo(withFiles(base, { 'package.json': JSON.stringify({ devDependencies: { subject: '1.0.0' }, pnpm: { overrides: { other: '1.0.0' } } }), 'patches/other@1.0.0.patch': 'diff' })));
    expect(result.code).toBe(0);
  });
});

describe('the archive check', () => {
  const run = (members: Parameters<typeof makeTarball>[0], options: TarOptions = {}) => {
    const root = createFakeRepo(base);
    const tarball = join(root, 'artifact.tgz');
    writeFileSync(tarball, makeTarball(members, options));
    return { root, tarball, result: runArchiveCli(root, ['--archive', tarball]) };
  };

  it('exits 1 naming the package and the member for a member inside a folder named after an excepted package', () => {
    const { result } = run([{ name: 'package/package.json', content: '{}' }, { name: 'package/dist/node_modules/subject/index.js', content: 'x' }]);
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject: package/dist/node_modules/subject/index.js: is a member inside a folder named after an excepted package');
  });

  it('exits 1 for the same member given through a long-name header', () => {
    const { result } = run([{ name: `package/${'d/'.repeat(80)}subject/index.js`, content: 'x' }], { longNames: 'pax' });
    expect(result.code).toBe(1);
    expect(result.err).toContain('is a member inside a folder named after an excepted package');
  });

  it.each(['package/dist/relocated.node', 'package/lib/a.so', 'package/lib/a.dylib', 'package/lib/a.dll'])('exits 1 for the native binary %s even outside an excepted folder', (name) => {
    const { result } = run([{ name, content: 'x' }]);
    expect(result.code).toBe(1);
    expect(result.err).toContain(`${name}: is a native binary`);
  });

  it('exits 0 for a clean tarball and prints the SHA-256 of the bytes it inspected', () => {
    const { tarball, result } = run([{ name: 'package/package.json', content: '{}' }, { name: 'package/dist/index.js', content: 'x' }]);
    expect(result.code).toBe(0);
    expect(result.out).toBe(`sha256 ${createHash('sha256').update(readFileSync(tarball)).digest('hex')} ${tarball}\n`);
  });

  it('prints the same digest on a refusal', () => {
    const { tarball, result } = run([{ name: 'package/x.node', content: 'x' }]);
    expect(result.code).toBe(1);
    expect(result.out).toContain(createHash('sha256').update(readFileSync(tarball)).digest('hex'));
  });

  it('exits 2 and prints no digest for a file that is not a tarball', () => {
    const root = createFakeRepo(base);
    writeFileSync(join(root, 'plain.txt'), 'not a tarball');
    const result = runArchiveCli(root, ['--archive', join(root, 'plain.txt')]);
    expect(result.code).toBe(2);
    expect(result.out).toBe('');
  });

  it.each([
    ['a bad header checksum', { badChecksum: true }],
    ['a truncated member', { truncate: true, noEndMarker: true }],
    ['no end marker', { noEndMarker: true }],
    ['data after the end marker', { trailingData: true }],
    ['an extended header key it does not handle', { paxBody: 'size=1' }],
    ['a repeated extended header key', { paxBody: ['path=a', 'path=b'] }],
    ['a single empty block as the end marker', { oneEndBlock: true }],
    ['a member size that is not octal', { badSize: true }],
    ['a long-name header that no member uses', { danglingLongName: true }],
  ])('exits 2 and prints no digest for %s', (_name, options) => {
    const { result } = run([{ name: 'package/package.json', content: '{}' }], options);
    expect(result.code).toBe(2);
    expect(result.out).toBe('');
  });

  it('refuses at the command boundary a file larger than the compressed limit', () => {
    const root = createFakeRepo(base);
    const tarball = join(root, 'big.tgz');
    writeFileSync(tarball, makeTarball([{ name: 'package/a.js', content: 'x'.repeat(5000) }]));
    const result = runArchiveCli(root, ['--archive', tarball], { maxCompressedBytes: 10, maxExpandedBytes: 1_000_000 });
    expect(result.code).toBe(2);
    expect(result.err).toContain('larger than');
  });

  it('exits 2 for a named pipe without waiting for it to be written', () => {
    const root = createFakeRepo(base);
    const pipe = join(root, 'pipe.tgz');
    expect(spawnSync('mkfifo', [pipe]).status).toBe(0);
    const result = runArchiveCli(root, ['--archive', pipe]);
    expect(result.code).toBe(2);
    expect(result.err).toContain('not a regular file');
  });

  it('exits 2 for a directory member that carries data', () => {
    expect(run([{ name: 'package/lib/', content: 'hidden', type: '5' }]).result.code).toBe(2);
  });

  it('does not call a directory with a native-looking suffix a binary', () => {
    expect(run([{ name: 'package/lib/engine.node/', content: '', type: '5' }]).result.code).toBe(0);
  });

  it('says it reads up to the limit and no further', () => {
    const root = createFakeRepo(base);
    const tarball = join(root, 'exact.tgz');
    const bytes = makeTarball([{ name: 'package/a.js', content: 'x' }]);
    writeFileSync(tarball, bytes);
    expect(runArchiveCli(root, ['--archive', tarball], { maxCompressedBytes: bytes.length, maxExpandedBytes: 1_000_000 }).code).toBe(0);
    expect(runArchiveCli(root, ['--archive', tarball], { maxCompressedBytes: bytes.length - 1, maxExpandedBytes: 1_000_000 }).code).toBe(2);
  });

  it('exits 2 when the path is a folder', () => {
    const root = createFakeRepo(base);
    expect(runArchiveCli(root, ['--archive', root]).code).toBe(2);
  });

  it('does not flag a member that is a file named like an excepted package, but flags a folder member', () => {
    expect(run([{ name: 'package/lib/subject', content: 'x' }]).result.code).toBe(0);
    expect(run([{ name: 'package/node_modules/subject/', content: '', type: '5' }]).result.code).toBe(1);
    expect(run([{ name: 'package/node_modules/subject', content: '', type: '5' }]).result.code).toBe(1);
  });

  const paxToken = (token: string, total: number): string => `${token} path=${'a'.repeat(total - token.length - 1 - 5 - 1)}\n`;

  it.each([['0x10', 16, 'hexadecimal'], ['+20', 20, 'a sign'], ['020', 20, 'a leading zero'], ['1e1', 10, 'an exponent']])('exits 2 for an extended header length written as %s (%s), the record being exactly as long as the number says', (token, total) => {
    const root = createFakeRepo(base);
    writeFileSync(join(root, 'p.tgz'), makeTarball([{ name: 'package/a.js', content: 'x' }], { paxRaw: paxToken(token, total) }));
    const result = runArchiveCli(root, ['--archive', join(root, 'p.tgz')]);
    expect(result.code).toBe(2);
    expect(result.err).toContain('extended header');
  });

  it('accepts the same record with a plain decimal length', () => {
    const root = createFakeRepo(base);
    writeFileSync(join(root, 'p.tgz'), makeTarball([{ name: 'package/a.js', content: 'x' }], { paxRaw: paxToken('21', 21) }));
    expect(runArchiveCli(root, ['--archive', join(root, 'p.tgz')]).code).toBe(0);
  });

  it('reads the name of a member in the old GNU layout without taking its time bytes for a path prefix', () => {
    const bytes = makeTarball([{ name: 'package/a.js', content: 'x' }], { gnuMagic: true });
    expect(readArchive(bytes).members).toEqual([{ path: 'package/a.js', isDirectory: false }]);
  });

  it('exits 2 for a member with an empty name', () => {
    expect(run([{ name: '', content: 'x' }]).result.code).toBe(2);
  });

  it('exits 2 for an archive that holds no member', () => {
    expect(run([]).result.code).toBe(2);
  });

  it('refuses a file larger than the compressed limit and an archive that expands past the expanded limit', () => {
    const bytes = makeTarball([{ name: 'package/a.js', content: 'x'.repeat(5000) }]);
    expect(() => readArchive(bytes, { maxCompressedBytes: 10, maxExpandedBytes: 1_000_000 })).toThrow('larger than');
    expect(() => readArchive(bytes, { maxCompressedBytes: 1_000_000, maxExpandedBytes: 2000 })).toThrow('expands past');
    expect(readArchive(bytes, { maxCompressedBytes: 1_000_000, maxExpandedBytes: 1_000_000 }).members).toEqual([{ path: 'package/a.js', isDirectory: false }]);
  });

  it('exits 2 for a gzip file that holds no tar archive', () => {
    const root = createFakeRepo(base);
    writeFileSync(join(root, 'odd.tgz'), makeTarball([]).subarray(0, 20));
    expect(runArchiveCli(root, ['--archive', join(root, 'odd.tgz')]).code).toBe(2);
  });

  it('exits 2 for a missing file and for a usage mistake', () => {
    const root = createFakeRepo(base);
    expect(runArchiveCli(root, ['--archive', join(root, 'missing.tgz')]).code).toBe(2);
    expect(runArchiveCli(root, ['--archive']).code).toBe(2);
    expect(runArchiveCli(root, ['--other', 'x']).code).toBe(2);
    expect(runArchiveCli(root, ['--archive', 'a', 'b']).code).toBe(2);
  });

  it('exits 2 when the exceptions file cannot be read', () => {
    const root = createFakeRepo({ ...base, exceptions: 'broken line\n' });
    writeFileSync(join(root, 'a.tgz'), makeTarball([{ name: 'package/a.js', content: 'x' }]));
    expect(runArchiveCli(root, ['--archive', join(root, 'a.tgz')]).code).toBe(2);
  });
});

describe('a synthetic publishable package packed with pnpm', () => {
  const pack = (files: Record<string, string>): string => {
    const root = createFakeRepo(base);
    const source = join(root, 'fixture-package');
    mkdirSync(source, { recursive: true });
    const repoManifest: { packageManager: string } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    writeFileSync(join(source, 'package.json'), JSON.stringify({ name: 'fixture-package', version: '1.0.0', packageManager: repoManifest.packageManager, files: ['dist'] }));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(source, path, '..'), { recursive: true });
      writeFileSync(join(source, path), content);
    }
    const packed = spawnSync('pnpm', ['pack', '--pack-destination', join(root, 'out')], { cwd: source, encoding: 'utf8' });
    expect(packed.status, packed.stderr).toBe(0);
    const { err } = runArchiveCli(root, ['--archive', join(root, 'out', 'fixture-package-1.0.0.tgz')]);
    return err === '' ? 'clean' : err;
  };

  it('is refused when the packed files include a folder named after an excepted package', () => {
    expect(pack({ 'dist/index.js': 'x', 'dist/node_modules/subject/lib.js': 'y' })).toContain('is a member inside a folder named after an excepted package');
  });

  it('is refused when the packed files include a native binary', () => {
    expect(pack({ 'dist/index.js': 'x', 'dist/engine.node': 'y' })).toContain('is a native binary');
  });

  it('passes when the packed files are clean', () => {
    expect(pack({ 'dist/index.js': 'x' })).toBe('clean');
  });
});
