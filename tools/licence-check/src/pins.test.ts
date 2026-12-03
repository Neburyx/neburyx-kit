import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.ts';
import { isExactVersion } from './pins.ts';
import { createFakeRepo, removeFakeRepos, type FakePackage } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const subject: FakePackage = { name: 'subject', version: '1.0.0' };
const transitive: FakePackage = { name: 'deep', version: '2.0.0' };
const host: FakePackage = { name: 'host', version: '1.0.0', dependencies: { deep: '2.0.0' } };
const manifest = (fields: Record<string, unknown>): string => JSON.stringify({ name: 'member', ...fields });

describe('declared pins against the lockfile importers', () => {
  it('accepts a valid exact pin in a workspace manifest and in the root manifest', () => {
    const result = runCli(createFakeRepo({ packages: [subject, host, transitive], importers: { '.': { devDependencies: { host: '1.0.0' } }, 'packages/member': { dependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { host: '1.0.0' } }), 'packages/member/package.json': manifest({ dependencies: { subject: '1.0.0' } }) } }));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it('exits 1 naming a manifest pin that the importer lacks', () => {
    const result = runCli(createFakeRepo({ packages: [subject, host, transitive], importers: { '.': { devDependencies: { host: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { host: '1.0.0', subject: '1.0.0' } }) } }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject: is pinned in package.json but the lockfile importer does not list it');
  });

  it('exits 1 for a pin of a package that is already in the tree only transitively', () => {
    const result = runCli(createFakeRepo({ packages: [host, transitive], importers: { '.': { devDependencies: { host: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { host: '1.0.0', deep: '2.0.0' } }) } }));
    expect(result.err).toContain('deep: is pinned in package.json but the lockfile importer does not list it');
  });

  it('exits 1 naming a stale importer entry that the manifest does not declare', () => {
    const result = runCli(createFakeRepo({ packages: [subject, host, transitive], importers: { '.': { devDependencies: { host: '1.0.0', subject: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { host: '1.0.0' } }) } }));
    expect(result.err).toContain('subject: is in the lockfile importer for . but package.json does not declare it (stale)');
  });

  it('exits 1 for a manifest version that differs from the importer', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { subject: '1.0.1' } }) } }));
    expect(result.err).toContain('subject: is 1.0.1 in package.json but 1.0.0 in the lockfile importer');
  });

  it('exits 1 for a pin that is not an exact version', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { subject: '^1.0.0' } }) } }));
    expect(result.err).toContain('subject: is pinned in package.json as ^1.0.0, which is not an exact version');
  });
});

describe('workspace manifests found on their own', () => {
  it('exits 1 for a new workspace package that has a pin and no lockfile importer', () => {
    const result = runCli(createFakeRepo({ packages: [subject, host, transitive], importers: { '.': { devDependencies: { host: '1.0.0' } } }, files: { 'packages/new/package.json': manifest({ dependencies: { subject: '1.0.0' } }) } }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject: is pinned in packages/new/package.json but the lockfile has no importer for packages/new');
  });

  it('accepts a new workspace package that declares nothing', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'packages/new/package.json': manifest({}) } }));
    expect(result.code).toBe(0);
  });

  it('exits 1 for a pin moved from devDependencies to dependencies', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ dependencies: { subject: '1.0.0' } }) } }));
    expect(result.err).toContain('subject: is in dependencies of package.json but in devDependencies of the lockfile importer');
  });

  it('does not call an auto-installed peer stale when the manifest declares it as a peer', () => {
    const result = runCli(createFakeRepo({ packages: [subject, host, transitive], importers: { '.': { devDependencies: { host: '1.0.0' }, dependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { host: '1.0.0' }, peerDependencies: { subject: '^1.0.0' } }) } }));
    expect(result.err).toBe('');
  });

  it('gives dependencies precedence when a package is declared in both dependencies and devDependencies', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { dependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ dependencies: { subject: '1.0.0' }, devDependencies: { subject: '1.0.0' } }) } }));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it('exits 1 for an exact pin whose resolved version differs from it', () => {
    const result = runCli(createFakeRepo({ packages: [{ name: 'subject', version: '2.0.0' }], importers: { '.': { devDependencies: { subject: '1.0.0' }, resolved: { subject: '2.0.0' } } }, files: { 'package.json': manifest({ devDependencies: { subject: '1.0.0' } }) } }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject: is pinned to 1.0.0 in package.json but the lockfile resolves 2.0.0');
  });

  it('exits 1 naming a lockfile importer whose workspace manifest is gone', () => {
    const result = runCli(createFakeRepo({ packages: [subject, host, transitive], importers: { '.': { devDependencies: { host: '1.0.0' } }, 'packages/gone': { dependencies: { subject: '1.0.0' } } }, withoutManifests: ['packages/gone'] }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('packages/gone: is a lockfile importer whose workspace package.json was not found (stale)');
  });

  it('exits 2 for a workspace package list written inline, so a member cannot be skipped', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'pnpm-workspace.yaml': "packages: ['packages/*']\n", 'packages/new/package.json': manifest({ dependencies: { subject: '1.0.0' } }) } }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('block list');
  });

  it('exits 2 for a workspace pattern the check does not read', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'pnpm-workspace.yaml': "packages:\n  - 'packages/**'\n" } }));
    expect(result.code).toBe(2);
  });

  it.each([['1.2.3', true], ['1.2.3-beta.1', true], ['1.2.3+build.5', true], ['^1.2.3', false], ['1.0.0-..', false], ['01.0.0', false], ['1.0.0-01', false], ['1.0.0-alpha..1', false], ['1.2', false], ['latest', false]])('reads %s as exact: %s', (specifier, exact) => {
    expect(isExactVersion(specifier)).toBe(exact);
  });
});

describe('declarations and links', () => {
  it('gives optionalDependencies precedence over dependencies and devDependencies for one name', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { optionalDependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest({ optionalDependencies: { subject: '1.0.0' }, dependencies: { subject: '1.0.0' }, devDependencies: { subject: '1.0.0' } }) } }));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it.each([
    ['a group that is not an object', { devDependencies: ['subject'] }],
    ['a specifier that is not a string', { devDependencies: { subject: 1 } }],
  ])('exits 2 for %s', (_name, fields) => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } } }, files: { 'package.json': manifest(fields) } }));
    expect(result.code).toBe(2);
  });

  it('exits 1 for a workspace link whose target is not a workspace package', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/a': { devDependencies: { member: 'link:../missing' } } }, files: { 'packages/a/package.json': manifest({ devDependencies: { member: 'workspace:*' } }) } }));
    expect(result.err).toContain('packages/a: links to packages/missing, which is not a workspace package');
  });

  it('exits 1 for a workspace pin that the lockfile resolves to a registry version', () => {
    const member: FakePackage = { name: 'member', version: '2.0.0' };
    const result = runCli(createFakeRepo({ packages: [member], importers: { '.': {}, 'packages/a': { devDependencies: { member: 'link:../b' }, resolved: { member: '2.0.0' } } }, files: { 'packages/a/package.json': manifest({ devDependencies: { member: 'workspace:*' } }), 'packages/b/package.json': manifest({}) } }));
    expect(result.err).toContain('member: is workspace:* in packages/a/package.json but the lockfile resolves 2.0.0, which is not the workspace package named member');
  });

  it('exits 1 for a workspace pin that resolves to a workspace package with another name', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/a': { devDependencies: { member: 'link:../b' } } }, files: { 'packages/a/package.json': manifest({ devDependencies: { member: 'workspace:*' } }), 'packages/b/package.json': JSON.stringify({ name: 'other' }) } }));
    expect(result.err).toContain('which is not the workspace package named member');
  });

  const aliasRepo = (specifier: string, memberName: string, memberVersion: string) => createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/a': { devDependencies: { member: 'link:../b' }, specifiers: { member: specifier } } }, files: { 'packages/a/package.json': manifest({ devDependencies: { member: specifier } }), 'packages/b/package.json': JSON.stringify({ name: memberName, version: memberVersion }) } });

  it.each([
    ['workspace:other@*', 'other', '1.0.0'],
    ['workspace:*', 'member', '3.1.0'],
    ['workspace:^1.0.0', 'member', '1.2.0'],
    ['workspace:~1.2.0', 'member', '1.2.9'],
    ['workspace:1.0.0', 'member', '1.0.0'],
  ])('accepts the workspace pin %s linked to a package named %s at %s', (specifier, memberName, memberVersion) => {
    const result = runCli(aliasRepo(specifier, memberName, memberVersion));
    expect(result.err).toBe('');
  });

  it.each([
    ['workspace:2.0.0', 'member', '1.0.0'],
    ['workspace:^2.0.0', 'member', '1.9.0'],
    ['workspace:~1.2.0', 'member', '1.3.0'],
    ['workspace:other@*', 'member', '1.0.0'],
    ['workspace:>=1.0.0', 'member', '1.0.0'],
  ])('exits 1 for the workspace pin %s linked to a package named %s at %s', (specifier, memberName, memberVersion) => {
    expect(runCli(aliasRepo(specifier, memberName, memberVersion)).err).toContain('which is not the workspace package named');
  });

  it('exits 2 for a snapshot that links a dependency to a path', () => {
    const text = "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    devDependencies:\n      alpha:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages:\n  alpha@1.0.0: {}\n\nsnapshots:\n  alpha@1.0.0:\n    dependencies:\n      helper: link:../helper\n";
    const result = runCli(createFakeRepo({ packages: [subject], lockfile: text }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('cannot validate');
  });

  it('accepts a workspace link whose target is a workspace package', () => {
    const result = runCli(createFakeRepo({ packages: [subject], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/a': { devDependencies: { member: 'link:../b' } } }, files: { 'packages/a/package.json': manifest({ devDependencies: { member: 'workspace:*' } }), 'packages/b/package.json': manifest({}) } }));
    expect(result.err).toBe('');
  });
});

describe('the five toolchain devDependencies pinned under the bootstrap exception', () => {
  const root = resolve(import.meta.dirname, '..', '..', '..');
  const rootManifest: { devDependencies: Record<string, string> } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const notice = readFileSync(resolve(root, 'NOTICE'), 'utf8');

  it.each(['typescript', 'vitest', 'eslint', 'typescript-eslint', '@types/node'])('has %s in the tree, in NOTICE, and passing the repo check', (name) => {
    const version = rootManifest.devDependencies[name];
    expect(version).toBeDefined();
    expect(notice).toMatch(new RegExp(`^${name.replace('/', '\\/')}@${version?.replaceAll('.', '\\.')} \\| (MIT|Apache-2\\.0)$`, 'm'));
    expect(runCli(root).code).toBe(0);
  });
});
