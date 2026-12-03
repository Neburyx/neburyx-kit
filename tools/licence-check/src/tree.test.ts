import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.ts';
import { storeFolderName } from './installed.ts';
import { parseLockfile } from './lockfile.ts';
import { classifyScopes } from './scope.ts';
import { createFakeRepo, REAL_LICENSE, removeFakeRepos, type FakePackage } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const alpha: FakePackage = { name: 'alpha', version: '1.0.0' };
const REAL_LOCKFILE = readFileSync(new URL('../../../pnpm-lock.yaml', import.meta.url), 'utf8');

describe('the lockfile documents', () => {
  it('exits 2 when no project document exists', () => {
    const result = runCli(createFakeRepo({ packages: [alpha], lockfile: "---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    configDependencies: {}\n    packageManagerDependencies:\n      pnpm:\n        specifier: 1.0.0\n        version: 1.0.0\n" }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('0 project documents');
  });

  it('exits 2 when two project documents exist', () => {
    const document = "lockfileVersion: '9.0'\n\nimporters:\n  .: {}\n";
    const result = runCli(createFakeRepo({ packages: [alpha], lockfile: `---\n${document}---\n${document}` }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('2 project documents');
  });

  it('leaves the package manager bootstrap document out of the tree', () => {
    const result = runCli(createFakeRepo({ packages: [alpha] }));
    expect(result.out).toContain('1 packages');
  });
});

describe('peer-qualified snapshots', () => {
  const peerA: FakePackage = { name: 'host', version: '2.0.0', peers: '(peer@1.0.0)' };
  const peerB: FakePackage = { name: 'host', version: '2.0.0', peers: '(peer@2.0.0)' };

  it('reports a package under two peer variants once', () => {
    const result = runCli(createFakeRepo({ packages: [peerA, peerB], importers: { '.': { devDependencies: { host: '2.0.0(peer@1.0.0)' } } } }));
    expect(result).toMatchObject({ code: 0, out: expect.stringContaining('1 packages') });
  });

  it('exits 1 naming a required peer variant that is not installed even when another variant is', () => {
    const result = runCli(createFakeRepo({ packages: [peerA, { ...peerB, installed: false }], importers: { '.': { devDependencies: { host: '2.0.0(peer@1.0.0)' } } }, noticeEntries: ['host@2.0.0 | MIT'] }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('host@2.0.0(peer@2.0.0): is in the lockfile but is not installed');
  });

  it('exits 1 naming installed copies of one package that declare different licences', () => {
    const result = runCli(createFakeRepo({ packages: [peerA, { ...peerB, licence: 'ISC' }], importers: { '.': { devDependencies: { host: '2.0.0(peer@1.0.0)' } } }, noticeEntries: ['host@2.0.0 | MIT'] }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('host@2.0.0: its installed copies declare different licences');
  });
});

describe('the installed tree against the lockfile', () => {
  it('exits 1 naming a non-optional package that is not installed', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, { name: 'beta', version: '1.0.0', installed: false }], importers: { '.': { devDependencies: { alpha: '1.0.0', beta: '1.0.0' } } } }));
    expect(result.err).toContain('beta@1.0.0: is in the lockfile but is not installed');
    expect(result.code).toBe(1);
  });

  it('exits 1 naming an optional package that is neither installed nor recorded as skipped', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, { name: 'native', version: '1.0.0', optional: true, installed: false }], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } } }));
    expect(result.err).toContain('native@1.0.0: an optional package is neither installed nor recorded as skipped');
  });

  it('accepts an optional package that pnpm recorded as skipped, judged from its NOTICE entry', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, { name: 'native', version: '1.0.0', optional: true, installed: false }], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'] }));
    expect(result.code).toBe(0);
  });

  it('exits 1 naming an installed package that the lockfile does not list', () => {
    const result = runCli(createFakeRepo({ packages: [alpha], extraFolders: { 'stray@9.9.9': { name: 'stray', version: '9.9.9', license: 'MIT' } } }));
    expect(result.err).toContain('stray@9.9.9: is installed but is not in the lockfile');
    expect(result.code).toBe(1);
  });

  it('exits 1 naming a manifest that carries another package identity', () => {
    const result = runCli(createFakeRepo({ packages: [alpha, { name: 'beta', version: '1.0.0', installedAs: { name: 'alpha', version: '1.0.0' } }], importers: { '.': { devDependencies: { alpha: '1.0.0', beta: '1.0.0' } } } }));
    expect(result.err).toContain('beta@1.0.0: the installed manifest says alpha@1.0.0');
    expect(result.code).toBe(1);
  });

  it('finds an installed package in a store folder pnpm shortened', () => {
    const long: FakePackage = { name: 'host', version: '2.0.0', peers: `(${'p'.repeat(60)}@1.0.0)` };
    const result = runCli(createFakeRepo({ packages: [long], importers: { '.': { devDependencies: { host: `2.0.0${long.peers}` } } }, maxLength: 60 }));
    expect(result.code).toBe(0);
  });
});

describe('the store folder name', () => {
  it('equals the folder pnpm itself created for a key over the length limit', () => {
    const key = '@typescript-eslint/eslint-plugin@8.72.1(@typescript-eslint/parser@8.72.1(eslint@10.14.0)(typescript@6.0.3))(eslint@10.14.0)(typescript@6.0.3)';
    expect(storeFolderName(key, 120)).toBe('@typescript-eslint+eslint-plugin@8.72.1_@typescript-eslint+parser@8.72.1_eslint@10.14.0_2093cf8c02777c91dc3cd8b6dbbc44b4');
  });

  it('equals the folder pnpm created for a nested peer key under the limit', () => {
    expect(storeFolderName('@vitest/mocker@5.0.5(vite@8.4.0(@types/node@24.19.2))', 120)).toBe('@vitest+mocker@5.0.5_vite@8.4.0_@types+node@24.19.2_');
  });
});

describe('scopes', () => {
  const lock = (importers: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>, packages: FakePackage[]) => {
    const root = createFakeRepo({ packages, importers });
    return parseLockfile(readFileSync(`${root}/pnpm-lock.yaml`, 'utf8'));
  };
  const toolchain: FakePackage = { name: 'tool', version: '1.0.0', dependencies: { shared: '1.0.0' } };
  const shared: FakePackage = { name: 'shared', version: '1.0.0' };
  const shipped: FakePackage = { name: 'shipped', version: '1.0.0' };

  it('marks a package reachable only from devDependencies as dev', () => {
    const scopes = classifyScopes(lock({ '.': { devDependencies: { tool: '1.0.0' } } }, [toolchain, shared]));
    expect(scopes.get('tool@1.0.0')?.scope).toBe('dev');
    expect(scopes.get('shared@1.0.0')?.scope).toBe('dev');
  });

  it('marks a package reachable from a production group as runtime, even when dev reaches it too', () => {
    const scopes = classifyScopes(lock({ '.': { devDependencies: { tool: '1.0.0' }, dependencies: { shared: '1.0.0' } } }, [toolchain, shared]));
    expect(scopes.get('shared@1.0.0')?.scope).toBe('runtime');
    expect(scopes.get('tool@1.0.0')?.scope).toBe('dev');
  });

  it('treats a package in the production group of a workspace member as runtime, because every importer is a production root and a link adds no path', () => {
    const scopes = classifyScopes(lock({ '.': { devDependencies: { tool: '1.0.0', member: 'link:tools/member' } }, 'tools/member': { dependencies: { shared: '1.0.0' } } }, [toolchain, shared]));
    expect(scopes.get('shared@1.0.0')?.scope).toBe('runtime');
    expect(scopes.get('shared@1.0.0')?.via[0]).toBe('tools/member');
  });

  it('counts a production path that comes from a resolved peer', () => {
    const host: FakePackage = { name: 'host', version: '1.0.0', dependencies: { peer: '1.0.0' } };
    const peer: FakePackage = { name: 'peer', version: '1.0.0' };
    const scopes = classifyScopes(lock({ '.': { dependencies: { host: '1.0.0' } } }, [host, peer]));
    expect(scopes.get('peer@1.0.0')?.scope).toBe('runtime');
  });

  it('keeps a workspace link out of the package list', () => {
    const parsed = lock({ '.': { devDependencies: { shipped: '1.0.0', member: 'link:tools/member' } }, 'tools/member': {} }, [shipped]);
    expect([...parsed.packages.keys()]).toEqual(['shipped@1.0.0']);
  });
});

describe('the repo lockfile', () => {
  it('reports every package identity of the project document once, with the five root devDependencies among them', () => {
    const parsed = parseLockfile(REAL_LOCKFILE);
    const projectDocument = REAL_LOCKFILE.split('\n---\n').at(-1) ?? '';
    const packagesSection = projectDocument.split('\npackages:\n')[1]?.split('\nsnapshots:\n')[0] ?? '';
    const listed = [...packagesSection.matchAll(/^ {2}'?([^\s']+@[^\s']+?)'?:$/gm)].map((match) => match[1]);
    expect(listed.length).toBeGreaterThan(100);
    expect([...parsed.packages.keys()].sort()).toEqual([...listed].sort());
    const manifest: { devDependencies: Record<string, string> } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    for (const [name, version] of Object.entries(manifest.devDependencies)) if (!name.startsWith('@neburyx-kit/')) expect(parsed.packages.has(`${name}@${version}`)).toBe(true);
  });
});

describe('what cannot be read is not the same as what is absent', () => {
  it('exits 2 for an installed manifest that is not valid JSON, even for a recorded skip', () => {
    const native: FakePackage = { name: 'native', version: '1.0.0', optional: true };
    const root = createFakeRepo({ packages: [alpha, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'] });
    writeFileSync(join(root, 'node_modules/.pnpm/native@1.0.0/node_modules/native/package.json'), '{ broken');
    const result = runCli(root);
    expect(result.code).toBe(2);
    expect(result.err).toContain('is not valid JSON');
  });

  it.skipIf(process.getuid?.() === 0)('exits 2 for an unreadable manifest, so a recorded skip cannot stand in for it', () => {
    const native: FakePackage = { name: 'native', version: '1.0.0', optional: true };
    const root = createFakeRepo({ packages: [alpha, native], importers: { '.': { devDependencies: { alpha: '1.0.0', native: '1.0.0' } } }, skipped: ['native@1.0.0'] });
    const manifestPath = join(root, 'node_modules/.pnpm/native@1.0.0/node_modules/native/package.json');
    chmodSync(manifestPath, 0o000);
    const result = runCli(root);
    chmodSync(manifestPath, 0o644);
    expect(result.code).toBe(2);
  });

  it('exits 2 for an installed manifest that is not an object', () => {
    const root = createFakeRepo({ packages: [alpha] });
    writeFileSync(join(root, 'node_modules/.pnpm/alpha@1.0.0/node_modules/alpha/package.json'), '[]');
    expect(runCli(root).code).toBe(2);
  });
});

describe('files that resolve outside the checkout', () => {
  const outside = (content: string): string => {
    const folder = createFakeRepo({ packages: [alpha] });
    writeFileSync(join(folder, 'elsewhere.txt'), content);
    return join(folder, 'elsewhere.txt');
  };
  const replaceWithLink = (root: string, path: string, target: string): void => {
    rmSync(join(root, path), { force: true });
    symlinkSync(target, join(root, path));
  };

  it.each(['pnpm-lock.yaml', 'NOTICE', 'LICENSE', 'config/notice-header.txt', 'config/refused-packages.txt', 'package.json', 'node_modules/.modules.yaml', 'node_modules/.pnpm/alpha@1.0.0/node_modules/alpha/package.json'])('exits 2 when %s is a link to a file outside the checkout', (path) => {
    const root = createFakeRepo({ packages: [alpha] });
    replaceWithLink(root, path, outside('{}'));
    const result = runCli(root);
    expect(result.code).toBe(2);
    expect(result.err).toContain('resolves outside the checkout');
  });

  it('exits 2 when the install store is a link to a folder outside the checkout', () => {
    const root = createFakeRepo({ packages: [alpha] });
    const elsewhere = createFakeRepo({ packages: [alpha] });
    rmSync(join(root, 'node_modules/.pnpm'), { recursive: true });
    symlinkSync(join(elsewhere, 'node_modules/.pnpm'), join(root, 'node_modules/.pnpm'));
    expect(runCli(root).err).toContain('resolves outside the checkout');
  });

  it('exits 2 for a store folder that is a link to a folder outside the checkout', () => {
    const root = createFakeRepo({ packages: [alpha] });
    const elsewhere = createFakeRepo({ packages: [alpha] });
    symlinkSync(join(elsewhere, 'node_modules/.pnpm/alpha@1.0.0'), join(root, 'node_modules/.pnpm/stray@1.0.0'));
    const result = runCli(root);
    expect(result.code).toBe(2);
    expect(result.err).toContain('resolves outside the checkout');
  });

  it('exits 2 for a scoped folder inside the store that is a link to a folder outside the checkout', () => {
    const root = createFakeRepo({ packages: [alpha] });
    const elsewhere = createFakeRepo({ packages: [alpha] });
    mkdirSync(join(root, 'node_modules/.pnpm/stray@1.0.0/node_modules'), { recursive: true });
    mkdirSync(join(elsewhere, 'scope-folder/inner'), { recursive: true });
    writeFileSync(join(elsewhere, 'scope-folder/inner/package.json'), '{}');
    symlinkSync(join(elsewhere, 'scope-folder'), join(root, 'node_modules/.pnpm/stray@1.0.0/node_modules/@scope'));
    const result = runCli(root);
    expect(result.code).toBe(2);
    expect(result.err).toContain('resolves outside the checkout');
  });

  it('follows a link that stays inside the checkout', () => {
    const root = createFakeRepo({ packages: [alpha] });
    writeFileSync(join(root, 'real-license'), REAL_LICENSE);
    replaceWithLink(root, 'LICENSE', join(root, 'real-license'));
    expect(runCli(root).code).toBe(0);
  });
});

describe('skipped peer variants and packages installed outside the store', () => {
  const variantA: FakePackage = { name: 'host', version: '2.0.0', peers: '(peer@1.0.0)' };
  const variantB: FakePackage = { name: 'host', version: '2.0.0', peers: '(peer@2.0.0)', optional: true, installed: false };

  it('accepts one installed peer variant beside one variant that pnpm recorded as skipped by its full key', () => {
    const result = runCli(createFakeRepo({ packages: [variantA, variantB], importers: { '.': { devDependencies: { host: '2.0.0(peer@1.0.0)' } } }, skipped: ['host@2.0.0(peer@2.0.0)'], noticeEntries: ['host@2.0.0 | MIT'] }));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it('exits 1 naming a package installed as a real folder directly in node_modules', () => {
    const root = createFakeRepo({ packages: [alpha] });
    mkdirSync(join(root, 'node_modules/stray'), { recursive: true });
    writeFileSync(join(root, 'node_modules/stray/package.json'), JSON.stringify({ name: 'stray', version: '1.0.0', license: 'MIT' }));
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.err).toContain('stray: is installed in node_modules but is not in the lockfile');
  });

  it('exits 1 for a stray scoped package and for one in a workspace package folder', () => {
    const root = createFakeRepo({ packages: [alpha], importers: { '.': { devDependencies: { alpha: '1.0.0' } }, 'packages/member': {} } });
    mkdirSync(join(root, 'node_modules/@scope/stray'), { recursive: true });
    mkdirSync(join(root, 'packages/member/node_modules/other'), { recursive: true });
    const result = runCli(root);
    expect(result.err).toContain('@scope/stray: is installed in node_modules but is not in the lockfile');
    expect(result.err).toContain('other: is installed in packages/member/node_modules but is not in the lockfile');
  });

  it('exits 1 for a link in node_modules that points to neither the store nor a workspace package', () => {
    const root = createFakeRepo({ packages: [alpha] });
    mkdirSync(join(root, 'somewhere'));
    symlinkSync(join(root, 'somewhere'), join(root, 'node_modules/linked'));
    expect(runCli(root).err).toContain('linked: is linked in node_modules to something other than the package the lockfile resolves for it');
  });

  it('exits 1 for a declared package linked to a different store folder than the lockfile resolves', () => {
    const other: FakePackage = { name: 'other', version: '1.0.0' };
    const root = createFakeRepo({ packages: [alpha, other], importers: { '.': { devDependencies: { alpha: '1.0.0', other: '1.0.0' } } } });
    symlinkSync(join(root, 'node_modules/.pnpm/other@1.0.0/node_modules/other'), join(root, 'node_modules/alpha'));
    expect(runCli(root).err).toContain('alpha: is linked in node_modules to something other than the package the lockfile resolves for it, or a workspace package');
  });

  const hoistRecord = (visibility: string): string => JSON.stringify({ nodeLinker: 'isolated', virtualStoreDir: '.pnpm', virtualStoreDirMaxLength: 120, skipped: [], hoistedDependencies: { 'other@1.0.0': { other: visibility } } });

  it('accepts a link to the package root of a public hoist that no importer declares', () => {
    const other: FakePackage = { name: 'other', version: '1.0.0' };
    const root = createFakeRepo({ packages: [alpha, other], importers: { '.': { devDependencies: { alpha: '1.0.0' } } }, modules: hoistRecord('public') });
    symlinkSync(join(root, 'node_modules/.pnpm/other@1.0.0/node_modules/other'), join(root, 'node_modules/other'));
    expect(runCli(root).err).toBe('');
  });

  it('refuses an undeclared link that pnpm did not record as a public hoist', () => {
    const other: FakePackage = { name: 'other', version: '1.0.0' };
    const root = createFakeRepo({ packages: [alpha, other], importers: { '.': { devDependencies: { alpha: '1.0.0' } } }, modules: hoistRecord('private') });
    symlinkSync(join(root, 'node_modules/.pnpm/other@1.0.0/node_modules/other'), join(root, 'node_modules/other'));
    expect(runCli(root).err).toContain('other: is linked in node_modules');
  });

  it('refuses a link into a subfolder of the package root and a link into a workspace subfolder', () => {
    const root = createFakeRepo({ packages: [alpha], importers: { '.': { devDependencies: { alpha: '1.0.0' } }, 'packages/member': {} } });
    mkdirSync(join(root, 'node_modules/.pnpm/alpha@1.0.0/node_modules/alpha/lib'), { recursive: true });
    mkdirSync(join(root, 'packages/member/src'), { recursive: true });
    rmSync(join(root, 'node_modules/alpha'), { force: true });
    symlinkSync(join(root, 'node_modules/.pnpm/alpha@1.0.0/node_modules/alpha/lib'), join(root, 'node_modules/alpha'));
    symlinkSync(join(root, 'packages/member/src'), join(root, 'node_modules/member-src'));
    const result = runCli(root);
    expect(result.err).toContain('alpha: is linked in node_modules');
    expect(result.err).toContain('member-src: is linked in node_modules');
  });

  it('exits 1 for a package installed inside a store folder that the lockfile does not list there', () => {
    const root = createFakeRepo({ packages: [alpha] });
    mkdirSync(join(root, 'node_modules/.pnpm/alpha@1.0.0/node_modules/stray'), { recursive: true });
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.err).toContain('stray in alpha@1.0.0: is installed inside the store folder but is not a package the lockfile lists');
  });

  it('still looks for stray packages when the lockfile lists none and no store exists', () => {
    const root = createFakeRepo({ packages: [], importers: { '.': {} }, noStore: true });
    mkdirSync(join(root, 'node_modules/stray'), { recursive: true });
    expect(runCli(root).err).toContain('stray: is installed in node_modules but is not in the lockfile');
  });

  it('does not take a store folder with a name that does not start with a dot for a package', () => {
    const root = createFakeRepo({ packages: [alpha], storeDir: 'store' });
    expect(runCli(root).err).toBe('');
  });

  it('leaves a peer variant missing when pnpm recorded only the bare name and version as skipped', () => {
    const variantA: FakePackage = { name: 'host', version: '2.0.0', peers: '(peer@1.0.0)' };
    const variantB: FakePackage = { name: 'host', version: '2.0.0', peers: '(peer@2.0.0)', optional: true, installed: false };
    const result = runCli(createFakeRepo({ packages: [variantA, variantB], importers: { '.': { devDependencies: { host: '2.0.0(peer@1.0.0)' } } }, skipped: ['host@2.0.0'], noticeEntries: ['host@2.0.0 | MIT'] }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('host@2.0.0(peer@2.0.0): an optional package is neither installed nor recorded as skipped');
  });

  it('accepts a link into the store and ignores dot entries', () => {
    const root = createFakeRepo({ packages: [alpha] });
    symlinkSync(join(root, 'node_modules/.pnpm/alpha@1.0.0/node_modules/alpha'), join(root, 'node_modules/alpha'));
    mkdirSync(join(root, 'node_modules/.bin'));
    expect(runCli(root).code).toBe(0);
  });
});
