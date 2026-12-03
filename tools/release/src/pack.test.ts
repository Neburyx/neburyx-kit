import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PackError } from './errors.ts';
import { packPackage, stageManifest } from './pack.ts';
import { listTarballMembers, sha256Of } from './tarball.ts';
import { createRepo, git, makeFolder, removeFolders, readFolders, syntheticFiles, writeFiles } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterAll(removeFolders);

const scratch = makeFolder('kit-release-scratch-');
const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function pack(root: string, outDir: string = makeFolder('kit-release-out-')) {
  return packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir, schemasDir: 'schemas', scratchRoot: scratch });
}

function expectRefusal(files: Record<string, string | null>, step: string, message: RegExp, mutate?: (root: string) => void): void {
  const root = createRepo(syntheticFiles(files));
  mutate?.(root);
  const out = makeFolder('kit-release-out-');
  const before = readFolders(scratch);
  let caught: unknown;
  try {
    pack(root, out);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(PackError);
  expect(caught).toMatchObject({ step, message: expect.stringMatching(message) });
  expect(readdirSync(out)).toEqual([]);
  expect(readFolders(scratch)).toEqual(before);
}

describe('refusing to pack', () => {
  it('names the step when the build fails and writes no tarball', () => {
    expectRefusal({ 'packages/sample/src/answer.ts': 'export const answer: number = "text";\n' }, 'build', /tsc|index|answer|error/i);
  });

  it('refuses when no schema file is tracked', () => {
    const files: Record<string, string | null> = { 'schemas/thing.schema.json': null, 'schemas/fixtures/thing/valid/one.json': null, 'schemas/fixtures/thing/invalid/two.json': null, 'schemas/README.md': null };
    expectRefusal(files, 'copy schemas', /no schema file/);
  });

  it('refuses when a tracked fixture is absent from the working tree', () => {
    expectRefusal({}, 'copy schemas', /schemas\/fixtures\/thing\/invalid\/two\.json is not in the working tree/, (root) => rmSync(join(root, 'schemas/fixtures/thing/invalid/two.json')));
  });

  it('refuses a package outside the scope and names the field', () => {
    expectRefusal({ 'packages/sample/package.json': JSON.stringify({ name: 'sample', version: '1.0.0' }) }, 'manifest', /name is not under/);
  });

  it('refuses a workspace entry in dependencies and names the field', () => {
    expectRefusal({ 'packages/sample/package.json': JSON.stringify({ name: '@neburyx-kit/sample', version: '1.0.0', dependencies: { '@neburyx-kit/other': 'workspace:*' } }) }, 'manifest', /dependencies has a workspace entry for @neburyx-kit\/other/);
  });

  it('refuses a missing changelog', () => {
    expectRefusal({ 'packages/sample/CHANGELOG.md': null }, 'copy files', /CHANGELOG\.md is missing/);
  });

  it('refuses a package folder outside the repository', () => {
    const root = createRepo(syntheticFiles());
    const other = createRepo(syntheticFiles());
    const options = { repoRoot: root, packageDir: join(other, 'packages/sample'), outDir: makeFolder('kit-release-out-'), schemasDir: 'schemas', scratchRoot: scratch };
    expect(() => packPackage(options)).toThrow(/not inside the repository/);
  });

  it('refuses an absolute or escaping schemas folder', () => {
    const root = createRepo(syntheticFiles());
    const other = createRepo(syntheticFiles());
    for (const schemasDir of [join(other, 'schemas'), '../schemas']) {
      expect(() => packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir: makeFolder('kit-release-out-'), schemasDir, scratchRoot: scratch })).toThrow(PackError);
    }
  });

  it.each([
    ['a workspace range that is not workspace:*', { '@neburyx-kit/other': 'workspace:^' }, /workspace range workspace:\^ for @neburyx-kit\/other/, {}],
    ['a workspace entry that is not a kit package', { 'left-pad': 'workspace:*' }, /left-pad, which is not a package of this repository/, {}],
    ['a workspace entry outside packages/', { '@neburyx-kit/../tools': 'workspace:*' }, /not under packages\//, {}],
    ['a sibling that is not found', { '@neburyx-kit/missing': 'workspace:*' }, /missing, which is not found under packages\//, {}],
    ['a sibling with another name', { '@neburyx-kit/other': 'workspace:*' }, /points at a package with another name/, { 'packages/other/package.json': JSON.stringify({ name: '@neburyx-kit/else', version: '1.0.0' }) }],
    ['a sibling with no semantic version', { '@neburyx-kit/other': 'workspace:*' }, /sibling with no semantic version/, { 'packages/other/package.json': JSON.stringify({ name: '@neburyx-kit/other', version: 'latest' }) }],
  ])('refuses %s and names the dependency', (_label, dependencies, message, extra) => {
    const manifest = JSON.stringify({ name: '@neburyx-kit/sample', version: '1.2.3', dependencies });
    expectRefusal({ 'packages/sample/package.json': manifest, ...extra }, 'manifest', message);
  });

  it('refuses an export whose target was not built', () => {
    const files = { 'packages/sample/package.json': JSON.stringify({ name: '@neburyx-kit/sample', version: '1.2.3', exports: { '.': './src/index.ts', './extra': './src/missing.ts' } }) };
    expectRefusal(files, 'verify', /export \.\/extra points at a file that was not built/);
  });

  it.each([
    ['an untracked file', {}, 'packages/sample/src/extra.ts'],
    ['an ignored file', { '.gitignore': 'packages/sample/src/hidden.ts\n' }, 'packages/sample/src/hidden.ts'],
  ])('refuses a package source that holds %s', (_label, files, stray) => {
    const root = createRepo(syntheticFiles(files));
    writeFiles(root, { [stray]: 'export const extra: number = 1;\n' });
    expect(() => pack(root)).toThrow(/git does not track/);
  });

  it('refuses a malformed package.json by a named step', () => {
    expectRefusal({ 'packages/sample/package.json': '{ not json' }, 'manifest', /not valid JSON/);
  });

  it('refuses an output folder that already holds a tarball', () => {
    const root = createRepo(syntheticFiles());
    const out = makeFolder('kit-release-out-');
    pack(root, out);
    expect(() => pack(root, out)).toThrow(/already holds a tarball/);
  });
});

describe('sibling dependencies and schemas', () => {
  const sibling = { 'packages/other/package.json': JSON.stringify({ name: '@neburyx-kit/other', version: '0.4.0' }) };

  function stagedManifest(files: Record<string, string | null>, options: { schemasDir?: string } = {}): Record<string, unknown> {
    const root = createRepo(syntheticFiles(files));
    const result = packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir: makeFolder('kit-release-out-'), scratchRoot: scratch, ...options });
    return JSON.parse(spawnSync('tar', ['-xOzf', result.tarball, 'package/package.json'], { encoding: 'utf8' }).stdout);
  }

  it('writes the sibling exact version in the same field and leaves the source manifest unchanged', () => {
    const source = JSON.stringify({ name: '@neburyx-kit/sample', version: '1.2.3', dependencies: { '@neburyx-kit/other': 'workspace:*', zod: '4.6.7' }, peerDependencies: { '@neburyx-kit/other': 'workspace:*' } });
    const root = createRepo(syntheticFiles({ 'packages/sample/package.json': source, ...sibling }));
    const result = packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir: makeFolder('kit-release-out-'), scratchRoot: scratch });
    const manifest: Record<string, unknown> = JSON.parse(spawnSync('tar', ['-xOzf', result.tarball, 'package/package.json'], { encoding: 'utf8' }).stdout);
    expect(manifest.dependencies).toEqual({ '@neburyx-kit/other': '0.4.0', zod: '4.6.7' });
    expect(manifest.peerDependencies).toEqual({ '@neburyx-kit/other': '0.4.0' });
    expect(readFileSync(join(root, 'packages/sample/package.json'), 'utf8')).toBe(source);
  });

  it('packs a package that exports ./testing with no schemas option and no schemas folder of its own', () => {
    const manifest = stagedManifest({ 'packages/sample/package.json': JSON.stringify({ name: '@neburyx-kit/sample', version: '1.2.3', exports: { '.': './src/index.ts', './testing': './src/index.ts' } }) });
    expect(manifest.files).not.toContain('schemas');
  });

  it('refuses a schemas folder with no tracked schema file, whether it is the option or the own folder', () => {
    const files = { 'packages/sample/schemas/README.md': '# none\n' };
    const root = createRepo(syntheticFiles(files));
    expect(() => packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir: makeFolder('kit-release-out-'), scratchRoot: scratch })).toThrow(/no schema file under packages\/sample\/schemas/);
  });

  it('stages the own schemas folder at schemas/, the option wins over it, and neither carries the other\'s files', () => {
    const own = { 'packages/sample/schemas/own.schema.json': '{"$id":"own"}\n', 'packages/sample/schemas/fixtures/a/valid/x.json': '{}\n' };
    const root = createRepo(syntheticFiles(own));
    const members = (options: { schemasDir?: string }) => listTarballMembers(packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir: makeFolder('kit-release-out-'), scratchRoot: scratch, ...options }).tarball).filter((member) => member.startsWith('package/schemas/'));
    expect(members({})).toEqual(['package/schemas/fixtures/a/valid/x.json', 'package/schemas/own.schema.json']);
    expect(members({ schemasDir: 'schemas' })).toEqual(['package/schemas/README.md', 'package/schemas/fixtures/thing/invalid/two.json', 'package/schemas/fixtures/thing/valid/one.json', 'package/schemas/thing.schema.json']);
    expect(members({ schemasDir: 'packages/sample/schemas' })).toEqual(['package/schemas/fixtures/a/valid/x.json', 'package/schemas/own.schema.json']);
  });
});

describe('the staged manifest', () => {
  const base = { name: '@neburyx-kit/sample', version: '1.0.0' };

  it('turns the development pin of Ajv into an optional peer only for a package that exports ./testing', () => {
    const withTesting = stageManifest({ ...base, exports: { '.': './src/index.ts', './testing': './src/testing/index.ts' }, devDependencies: { ajv: '8.20.0' } }, true);
    expect(withTesting.peerDependencies).toEqual({ ajv: '8.20.0' });
    expect(withTesting.peerDependenciesMeta).toEqual({ ajv: { optional: true } });
    const without = stageManifest({ ...base, devDependencies: { ajv: '8.20.0' } }, false);
    expect(without.peerDependencies).toBeUndefined();
    expect(without.devDependencies).toBeUndefined();
  });
});

describe('packing a package', () => {
  it('writes one tarball named for the package and holds exactly the built files, the tracked schemas and the documents', () => {
    const root = createRepo(syntheticFiles());
    const manifestBefore = readFileSync(join(root, 'packages/sample/package.json'), 'utf8');
    const out = makeFolder('kit-release-out-');
    const result = pack(root, out);
    expect(readdirSync(out)).toEqual(['neburyx-kit-sample-1.2.3.tgz']);
    const tracked = git(root, ['ls-files', 'schemas']).split('\n').filter((line) => line !== '');
    expect(listTarballMembers(result.tarball)).toEqual(
      ['package/CHANGELOG.md', 'package/LICENSE', 'package/NOTICE', 'package/README.md', 'package/dist/answer.d.ts', 'package/dist/answer.js', 'package/dist/index.d.ts', 'package/dist/index.js', 'package/package.json', ...tracked.map((path) => `package/${path}`)].sort(),
    );
    expect(readFileSync(join(root, 'packages/sample/package.json'), 'utf8')).toBe(manifestBefore);
    expect(existsSync(join(root, 'packages/sample/dist'))).toBe(false);
  });

  it('writes a manifest that points at files in the tarball and holds no workspace entry or private flag', () => {
    const root = createRepo(syntheticFiles());
    const result = pack(root);
    const text = spawnSync('tar', ['-xOzf', result.tarball, 'package/package.json'], { encoding: 'utf8' }).stdout;
    const manifest: Record<string, unknown> = JSON.parse(text);
    expect(manifest).toMatchObject({ name: '@neburyx-kit/sample', version: '1.2.3', main: './dist/index.js', types: './dist/index.d.ts', exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } });
    expect(manifest.private).toBeUndefined();
    expect(manifest.devDependencies).toBeUndefined();
    expect(text).not.toContain('workspace:');
  });

  it('emits declarations whose relative imports end in .js', () => {
    const root = createRepo(syntheticFiles());
    const result = pack(root);
    const declaration = spawnSync('tar', ['-xOzf', result.tarball, 'package/dist/index.d.ts'], { encoding: 'utf8' }).stdout;
    expect(declaration).toContain("'./answer.js'");
    expect(declaration).not.toContain('.ts\'');
  });

  it('rewrites module specifiers in declarations but not string literal types', () => {
    const root = createRepo(syntheticFiles({ 'packages/sample/src/answer.ts': "export const answer: number = 42;\nexport type Path = './x.ts';\n" }));
    const declaration = spawnSync('tar', ['-xOzf', pack(root).tarball, 'package/dist/answer.d.ts'], { encoding: 'utf8' }).stdout;
    expect(declaration).toContain("'./x.ts'");
  });

  it('leaves only the tarball in the output folder and keeps the staging folder out of it', () => {
    const root = createRepo(syntheticFiles());
    const out = makeFolder('kit-release-out-');
    pack(root, out);
    expect(readdirSync(out)).toEqual(['neburyx-kit-sample-1.2.3.tgz']);
  });

  it('prints a digest that equals a fresh hash of the file it wrote', () => {
    const root = createRepo(syntheticFiles());
    const result = pack(root);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Of(result.tarball)).toBe(result.sha256);
  });

  it('packs a package with no schemas folder when none is asked for', () => {
    const root = createRepo(syntheticFiles());
    const result = packPackage({ repoRoot: root, packageDir: 'packages/sample', outDir: makeFolder('kit-release-out-') });
    expect(listTarballMembers(result.tarball).some((member) => member.startsWith('package/schemas/'))).toBe(false);
  });
});

describe('the real packages with their own schemas', () => {
  const schemaMembers = (packageDir: string, schemasDir?: string): string[] => {
    const result = packPackage({ repoRoot: KIT_ROOT, packageDir, outDir: makeFolder('kit-release-out-'), scratchRoot: scratch, ...(schemasDir === undefined ? {} : { schemasDir }) });
    return listTarballMembers(result.tarball).filter((member) => member.startsWith('package/schemas/'));
  };

  it('ships only its own files for contracts (the root schemas folder) and for evals (its own folder), and nothing of the other', () => {
    const rootFiles = git(KIT_ROOT, ['ls-files', 'schemas']).split('\n').filter((line) => line !== '').map((path) => `package/${path}`).sort();
    const evalsFiles = git(KIT_ROOT, ['ls-files', 'packages/evals/schemas']).split('\n').filter((line) => line !== '').map((path) => `package/schemas/${path.slice('packages/evals/schemas/'.length)}`).sort();
    expect(schemaMembers('packages/contracts', 'schemas').sort()).toEqual(rootFiles);
    expect(schemaMembers('packages/evals').sort()).toEqual(evalsFiles);
    expect(rootFiles.some((member) => member.includes('eval-'))).toBe(false);
    expect(evalsFiles.some((member) => member.includes('count-label'))).toBe(false);
  });

  it('stages evals with the same exact Ajv optional peer as contracts and no workspace range', () => {
    const peer = (packageDir: string, schemasDir?: string): unknown => {
      const result = packPackage({ repoRoot: KIT_ROOT, packageDir, outDir: makeFolder('kit-release-out-'), scratchRoot: scratch, ...(schemasDir === undefined ? {} : { schemasDir }) });
      const text = spawnSync('tar', ['-xOzf', result.tarball, 'package/package.json'], { encoding: 'utf8' }).stdout;
      expect(text).not.toContain('workspace:');
      const manifest: { peerDependencies?: Record<string, string>; peerDependenciesMeta?: unknown } = JSON.parse(text);
      expect(manifest.peerDependenciesMeta).toEqual({ ajv: { optional: true } });
      return manifest.peerDependencies;
    };
    expect(peer('packages/evals')).toEqual(peer('packages/contracts', 'schemas'));
  });
});
