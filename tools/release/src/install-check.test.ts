import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chainsTo, closureEdges, forgivenEdges, graphDifferences } from './graph.ts';
import { createHash } from 'node:crypto';
import { checkEmptyWorkspaceInstall, isSupportedRange, satisfies, type InstallArtifact, type InstallOptions } from './install-check.ts';
import { packPackage } from './pack.ts';
import { makeFolder, removeFolders } from './test-support.ts';
import { sha256Of } from './tarball.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TIMEOUT = 120_000;
const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KIT_LOCKFILE = join(KIT_ROOT, 'pnpm-lock.yaml');

let stub: ChildProcess;
let registry = '';
let requestLog = '';
let scratchRoot = '';
let served = '';
const requests: string[] = [];

beforeAll(async () => {
  scratchRoot = makeFolder('kit-install-scratch-');
  requestLog = join(makeFolder('kit-install-log-'), 'requests.log');
  writeFileSync(requestLog, '');
  served = makeFolder('kit-install-served-');
  stub = spawn(process.execPath, [fileURLToPath(new URL('./test-registry.ts', import.meta.url)), requestLog, served], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise<string>((resolve) => stub.stdout?.once('data', (chunk: Buffer) => resolve(chunk.toString().trim())));
  registry = `http://127.0.0.1:${port}/`;
}, TIMEOUT);

afterAll(() => {
  stub.kill();
  removeFolders();
});

function makeTarball(folder: string, name: string, version: string, extra: Record<string, unknown> = {}): InstallArtifact {
  const source = join(folder, `${name.replace('/', '-')}-${version}-src`);
  mkdirSync(join(source, 'package'), { recursive: true });
  writeFileSync(join(source, 'package', 'package.json'), JSON.stringify({ name, version, type: 'module', main: 'index.js', ...extra }));
  writeFileSync(join(source, 'package', 'index.js'), 'export const ready = true;\n');
  const tarball = join(folder, `${name.replace(/[@/]/g, '').replace('-', '')}-${version}.tgz`);
  spawnSync('tar', ['-czf', tarball, '-C', source, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  return { name, version, tarball, sha256: sha256Of(tarball) };
}

function check(artifacts: readonly InstallArtifact[], extra: Partial<InstallOptions> = {}) {
  writeFileSync(requestLog, '');
  const result = checkEmptyWorkspaceInstall({ artifacts, registry, scratchRoot, ...extra });
  requests.splice(0, requests.length, ...readFileSync(requestLog, 'utf8').split('\n').filter((line) => line !== ''));
  return result;
}

const scratchLeft = (): string[] => readdirSync(scratchRoot);
const kitRequests = (): string[] => requests.filter((url) => decodeURIComponent(url).includes('@neburyx'));

describe('what the check refuses before it installs', () => {
  it('a tarball that does not have the SHA-256 it was given', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const result = check([{ ...a, sha256: '0'.repeat(64) }]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toMatch(/does not have the SHA-256 it was given/);
    expect(requests).toEqual([]);
    expect(scratchLeft()).toEqual([]);
  });

  it('a sibling that is missing, and one that is another version', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.1');
    const needsMissing = makeTarball(folder, '@neburyx-kit/b', '1.0.0', { dependencies: { '@neburyx-kit/c': '^1.0.0' } });
    expect(check([needsMissing]).lines.join('\n')).toContain('@neburyx-kit/c, which is not among the given tarballs');
    const needsExact = makeTarball(folder, '@neburyx-kit/d', '1.0.0', { dependencies: { '@neburyx-kit/a': '1.0.0' } });
    const result = check([a, needsExact]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('another version');
    expect(kitRequests()).toEqual([]);
    expect(scratchLeft()).toEqual([]);
  });

  it.each([
    ['directly', { '@neburyx/service': '1.0.0' }],
    ['through an alias', { friendly: 'npm:@neburyx/service@1.0.0' }],
  ])('a tarball that depends on a product package %s, naming the chain', (_label, dependencies) => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0', { dependencies });
    const result = check([a]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('@neburyx-kit/a > ');
    expect(requests).toEqual([]);
  });

  it('a range a kit package declares for a third-party package that is not an exact pin', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0', { dependencies: { zod: '^4.0.0' } });
    expect(check([a], { unverifiedThirdParty: true }).lines.join('\n')).toContain('not an exact pin');
  });

  it('an alias of a sibling at a version the given tarball does not satisfy', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '2.0.0');
    const b = makeTarball(folder, '@neburyx-kit/b', '1.0.0', { dependencies: { friendly: 'npm:@neburyx-kit/a@1.0.0' } });
    expect(check([a, b]).exitCode).toBe(1);
    expect(kitRequests()).toEqual([]);
  });
});

describe('what the check refuses about the artifacts it is given', () => {
  it.each([
    ['another name', { name: '@neburyx-kit/z' }],
    ['another version', { version: '9.9.9' }],
  ])('a tarball whose manifest is %s than the one expected', (_label, change) => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const result = check([{ ...a, ...change }]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('is not the expected');
    expect(requests).toEqual([]);
    expect(scratchLeft()).toEqual([]);
  });

  it('a package name that climbs out of the scratch folder, writing nothing outside it', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const before = readdirSync(scratchRoot);
    const result = check([{ ...a, name: '@neburyx-kit/../../escape' }]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('is not a kit package name');
    expect(readdirSync(scratchRoot)).toEqual(before);
    expect(readdirSync(scratchRoot)).toEqual([]);
  });

  it('a suite package that was not given, and a name outside the kit scope', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    expect(check([a], { suite: ['@neburyx-kit/other'] }).lines.join('\n')).toContain('is not among the given tarballs');
    expect(check([{ ...a, name: 'plain' }]).lines.join('\n')).toContain('is not a kit package name');
  });

  it('two tarballs that were given with the same file name from different folders', () => {
    const a = makeTarball(makeFolder('kit-install-one-'), '@neburyx-kit/a', '1.0.0');
    const folder = makeFolder('kit-install-two-');
    const b = makeTarball(folder, '@neburyx-kit/b', '1.0.0');
    const renamed = join(folder, 'a.tgz');
    copyFileSync(b.tarball, renamed);
    const first = join(makeFolder('kit-install-three-'), 'a.tgz');
    copyFileSync(a.tarball, first);
    const result = check([{ ...a, tarball: first }, { ...b, tarball: renamed }]);
    expect(result.exitCode, result.lines.join('\n')).toBe(0);
    expect(result.lines).toContain(`sha256 ${a.sha256} @neburyx-kit/a`);
    expect(result.lines).toContain(`sha256 ${b.sha256} @neburyx-kit/b`);
  }, TIMEOUT);

  it('a sibling range form that is not supported, without a registry query', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const b = makeTarball(folder, '@neburyx-kit/b', '1.0.0', { dependencies: { '@neburyx-kit/a': '>=1.0.0' } });
    const result = check([a, b]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('not supported');
    expect(kitRequests()).toEqual([]);
  });

  it('a package with third-party dependencies and no kit lockfile to verify them', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0', { dependencies: { 'zz-not-published': '1.0.0' } });
    const result = check([a]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('a kit lockfile is required');
    expect(requests).toEqual([]);
  });
});

describe('what the check refuses after it installs', () => {
  it('a corrupt tarball, removing the scratch workspace', () => {
    const folder = makeFolder('kit-install-tgz-');
    const bad = join(folder, 'corrupt-1.0.0.tgz');
    writeFileSync(bad, 'not a tarball');
    const result = check([{ name: '@neburyx-kit/corrupt', version: '1.0.0', tarball: bad, sha256: sha256Of(bad) }]);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toMatch(/package\.json/);
    expect(scratchLeft()).toEqual([]);
  }, TIMEOUT);

  it('a tarball whose bytes change after the install', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const result = check([a], { afterInstall: ({ tarballs }) => appendFileSync(join(tarballs, readdirSync(tarballs)[0] ?? ''), 'x') });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('no longer has the verified SHA-256');
    expect(scratchLeft()).toEqual([]);
  }, TIMEOUT);

  it('a lockfile that resolves a kit package to a different local tarball', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const result = check([a], {
      afterInstall: ({ workspace }) => {
        const path = join(workspace, 'pnpm-lock.yaml');
        writeFileSync(path, readFileSync(path, 'utf8').replace(/integrity: sha512-[^,}]+/g, 'integrity: sha512-AAAA'));
      },
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('is not the verified tarball');
  }, TIMEOUT);

  it('a lockfile that resolves a kit package from a registry entry', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const result = check([a], {
      afterInstall: ({ workspace }) => {
        const path = join(workspace, 'pnpm-lock.yaml');
        writeFileSync(path, readFileSync(path, 'utf8').replace(/file:tarballs\/[^'\s,}]+/g, '1.0.0'));
      },
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('something other than a given tarball');
  }, TIMEOUT);

  it('a product package found in the installed tree', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const result = check([a], { afterInstall: ({ workspace }) => mkdirSync(join(workspace, 'node_modules', '@neburyx', 'service'), { recursive: true }) });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('a product package is installed');
  }, TIMEOUT);

  it('a failing import probe', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0');
    const probe = join(folder, 'probe.mjs');
    writeFileSync(probe, "throw new Error('probe failed');\n");
    expect(check([a], { probeFile: probe }).lines.join('\n')).toContain('the import probe failed');
  }, TIMEOUT);
});

describe('a clean install', () => {
  it('installs given tarballs and a sibling alias from local files only, probes them, prints each digest and removes the workspace', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.2.0');
    const b = makeTarball(folder, '@neburyx-kit/b', '1.0.0', { dependencies: { '@neburyx-kit/a': '^1.0.0', friendly: 'npm:@neburyx-kit/a@~1.2.0' } });
    const result = check([a, b]);
    expect(result.exitCode, result.lines.join('\n')).toBe(0);
    expect(result.lines).toContain(`sha256 ${a.sha256} @neburyx-kit/a`);
    expect(result.lines).toContain(`sha256 ${b.sha256} @neburyx-kit/b`);
    expect(result.lines.join('\n')).toContain('configured registry or the local package store');
    expect(kitRequests()).toEqual([]);
    expect(scratchLeft()).toEqual([]);
  }, TIMEOUT);
});

describe('a kit package reached through a third-party package', () => {
  it('is never requested from a registry, so the install fails without a kit query', () => {
    const folder = makeFolder('kit-install-tgz-');
    const third = makeTarball(folder, 'zz-third', '1.0.0', { dependencies: { '@neburyx-kit/ghost': '1.0.0' } });
    copyFileSync(third.tarball, join(served, 'zz-third-1.0.0.tgz'));
    const integrity = `sha512-${createHash('sha512').update(readFileSync(third.tarball)).digest('base64')}`;
    writeFileSync(join(served, 'zz-third.json'), JSON.stringify({ name: 'zz-third', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { name: 'zz-third', version: '1.0.0', dependencies: { '@neburyx-kit/ghost': '1.0.0' }, dist: { tarball: '__ORIGIN__/zz-third/-/zz-third-1.0.0.tgz', integrity } } } }));
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0', { dependencies: { 'zz-third': '1.0.0' } });
    const result = check([a], { unverifiedThirdParty: true });
    expect(result.exitCode).toBe(1);
    expect(requests.some((url) => url.includes('zz-third'))).toBe(true);
    expect(kitRequests()).toEqual([]);
    expect(scratchLeft()).toEqual([]);
  }, TIMEOUT);
});

describe('the registry stub', () => {
  it('sees a request for a third-party package the install needs, so its silence about kit packages is meaningful', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0', { dependencies: { 'zz-not-published': '1.0.0' } });
    const result = check([a], { unverifiedThirdParty: true });
    expect(result.exitCode).toBe(1);
    expect(requests.some((url) => url.includes('zz-not-published'))).toBe(true);
    expect(kitRequests()).toEqual([]);
  }, TIMEOUT);
});

describe('the real contracts tarball', () => {
  it('installs with its suite and the Ajv peer, and its third-party graph equals the kit lockfile', () => {
    const out = makeFolder('kit-install-out-');
    const packed = packPackage({ repoRoot: KIT_ROOT, packageDir: 'packages/contracts', outDir: out, schemasDir: 'schemas' });
    const result = checkEmptyWorkspaceInstall({ artifacts: [{ name: packed.name, version: packed.version, tarball: packed.tarball, sha256: packed.sha256 }], kitLockfile: KIT_LOCKFILE, suite: ['@neburyx-kit/contracts'], preferOffline: true, scratchRoot });
    expect(result.exitCode, result.lines.join('\n')).toBe(0);
    expect(result.lines).toContain('contract suite of @neburyx-kit/contracts: no problems');
    expect(result.lines).toContain(`sha256 ${packed.sha256} @neburyx-kit/contracts`);
    expect(scratchLeft()).toEqual([]);
  }, TIMEOUT);

  it('reports a third-party version taken from the wrong lockfile path', () => {
    const out = makeFolder('kit-install-out-');
    const packed = packPackage({ repoRoot: KIT_ROOT, packageDir: 'packages/contracts', outDir: out, schemasDir: 'schemas' });
    const result = checkEmptyWorkspaceInstall({
      artifacts: [{ name: packed.name, version: packed.version, tarball: packed.tarball, sha256: packed.sha256 }],
      kitLockfile: KIT_LOCKFILE,
      suite: ['@neburyx-kit/contracts'],
      preferOffline: true,
      scratchRoot,
      afterInstall: ({ workspace }) => {
        const path = join(workspace, 'pnpm-lock.yaml');
        writeFileSync(path, readFileSync(path, 'utf8').replace('\n      json-schema-traverse: 1.0.0', '\n      json-schema-traverse: 0.4.1'));
      },
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toMatch(/differs from the kit lockfile|holds no snapshot for json-schema-traverse@0\.4\.1/);
  }, TIMEOUT);
});

describe('the dependency graph reader', () => {
  const lock = (snapshots: string): string => `lockfileVersion: '9.0'\n\nimporters: {}\n\npackages: {}\n\nsnapshots:\n\n${snapshots}`;

  it('fails when a root has no snapshot or a dependency has none', () => {
    expect(() => closureEdges(lock("  a@1.0.0: {}\n"), ['b@1.0.0'])).toThrow(/no snapshot for b@1\.0\.0/);
    expect(() => closureEdges(lock("  a@1.0.0:\n    dependencies:\n      c: 1.0.0\n"), ['a@1.0.0'])).toThrow(/no snapshot for c@1\.0\.0, a dependency of a@1\.0\.0/);
  });

  it('compares peer-qualified paths, so the same version under another peer context differs', () => {
    const one = lock("  a@1.0.0:\n    dependencies:\n      c: 1.0.0(p@1.0.0)\n\n  c@1.0.0(p@1.0.0): {}\n\n  p@1.0.0: {}\n");
    const two = lock("  a@1.0.0:\n    dependencies:\n      c: 1.0.0(p@2.0.0)\n\n  c@1.0.0(p@2.0.0): {}\n\n  p@2.0.0: {}\n");
    expect(graphDifferences(one, one, ['a@1.0.0'])).toEqual([]);
    expect(graphDifferences(one, two, ['a@1.0.0']).length).toBeGreaterThan(0);
  });

  it('ignores a peer the install does not hold at all, and still reports one held at another version', () => {
    const wanted = lock("  a@1.0.0:\n    dependencies:\n      c: 1.0.0(p@1.0.0(q@3.0.0))\n\n  c@1.0.0(p@1.0.0(q@3.0.0)): {}\n\n  p@1.0.0(q@3.0.0): {}\n");
    const without = lock("  a@1.0.0:\n    dependencies:\n      c: 1.0.0\n\n  c@1.0.0: {}\n");
    const other = lock("  a@1.0.0:\n    dependencies:\n      c: 1.0.0(p@2.0.0)\n\n  c@1.0.0(p@2.0.0): {}\n\n  p@2.0.0: {}\n");
    expect(graphDifferences(wanted, without, ['a@1.0.0'])).toEqual([]);
    expect(graphDifferences(wanted, other, ['a@1.0.0']).length).toBeGreaterThan(0);
  });

  const lockWith = (packages: string, snapshots: string): string => `lockfileVersion: '9.0'\n\nimporters: {}\n\npackages:\n\n${packages}\nsnapshots:\n\n${snapshots}`;
  const without = lock("  a@1.0.0:\n    dependencies:\n      b: 1.0.0\n\n  b@1.0.0: {}\n");

  it('reports a required dependency the install does not hold, and a package held at another version', () => {
    const wanted = lock("  a@1.0.0:\n    dependencies:\n      b: 1.0.0\n      o: 2.0.0\n\n  b@1.0.0: {}\n\n  o@2.0.0: {}\n");
    const changed = lock("  a@1.0.0:\n    dependencies:\n      b: 1.0.1\n\n  b@1.0.1: {}\n");
    expect(graphDifferences(wanted, without, ['a@1.0.0'])).toEqual(['missing a@1.0.0>o@2.0.0']);
    expect(graphDifferences(wanted, changed, ['a@1.0.0']).length).toBeGreaterThan(0);
  });

  it('leaves out an uninstalled package the parent lists as optional or declares as a peer, and names it', () => {
    const optional = lock("  a@1.0.0:\n    dependencies:\n      b: 1.0.0\n    optionalDependencies:\n      o: 2.0.0\n\n  b@1.0.0: {}\n\n  o@2.0.0:\n    dependencies:\n      z: 1.0.0\n\n  z@1.0.0: {}\n");
    expect(graphDifferences(optional, without, ['a@1.0.0'])).toEqual([]);
    expect(forgivenEdges(optional, without, ['a@1.0.0'])).toEqual(['a@1.0.0>o']);
    const peer = lockWith("  a@1.0.0:\n    peerDependencies:\n      o: ^2.0.0\n", "  a@1.0.0:\n    dependencies:\n      b: 1.0.0\n      o: 2.0.0\n\n  b@1.0.0: {}\n\n  o@2.0.0: {}\n");
    expect(graphDifferences(peer, without, ['a@1.0.0'])).toEqual([]);
    expect(forgivenEdges(peer, without, ['a@1.0.0'])).toEqual(['a@1.0.0>o']);
  });
});

describe('the helpers', () => {
  it('reads caret, tilde and exact ranges', () => {
    expect(satisfies('1.2.3', '^1.0.0')).toBe(true);
    expect(satisfies('2.0.0', '^1.0.0')).toBe(false);
    expect(satisfies('0.2.5', '^0.2.1')).toBe(true);
    expect(satisfies('0.3.0', '^0.2.1')).toBe(false);
    expect(satisfies('1.2.9', '~1.2.0')).toBe(true);
    expect(satisfies('1.3.0', '~1.2.0')).toBe(false);
    expect(satisfies('1.0.0', '1.0.0')).toBe(true);
    expect(satisfies('1.0.1', '1.0.0')).toBe(false);
    expect(satisfies('1.0.0', '>=1.0.0')).toBe(false);
    expect(satisfies('1.0.0-rc.1', '1.0.0-rc.1')).toBe(true);
    expect(satisfies('1.0.0-rc.2', '1.0.0-rc.1')).toBe(false);
    expect(satisfies('1.0.0-rc.1', '^1.0.0')).toBe(false);
    expect(isSupportedRange('>=1.0.0')).toBe(false);
    expect(isSupportedRange('^1.0.0')).toBe(true);
  });

  it('finds a product package reached through a transitive dependency in a lockfile', () => {
    const lockfile = `lockfileVersion: '9.0'\n\nimporters: {}\n\npackages: {}\n\nsnapshots:\n\n  parent@1.0.0:\n    dependencies:\n      '@neburyx/service': 2.0.0\n\n  '@neburyx/service@2.0.0': {}\n`;
    expect(chainsTo(lockfile, '@neburyx/')).toEqual(['@neburyx/service@2.0.0', 'parent@1.0.0>@neburyx/service@2.0.0']);
  });

  it('checks the real kit lockfile is readable', () => {
    expect(chainsTo(readFileSync(KIT_LOCKFILE, 'utf8'), '@neburyx/')).toEqual([]);
  });
});
