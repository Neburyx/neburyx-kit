import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chainsTo } from './graph.ts';
import { checkEmptyWorkspaceInstall, satisfies, type InstallOptions } from './install-check.ts';
import { packPackage } from './pack.ts';
import { makeFolder, removeFolders } from './test-support.ts';
import { sha256Of } from './tarball.ts';

const TIMEOUT = 120_000;
const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KIT_LOCKFILE = join(KIT_ROOT, 'pnpm-lock.yaml');

let stub: ChildProcess;
let registry = '';
let requestLog = '';
let scratchRoot = '';
const requests: string[] = [];

beforeAll(async () => {
  scratchRoot = makeFolder('kit-install-scratch-');
  requestLog = join(makeFolder('kit-install-log-'), 'requests.log');
  writeFileSync(requestLog, '');
  stub = spawn(process.execPath, [fileURLToPath(new URL('./test-registry.ts', import.meta.url)), requestLog], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise<string>((resolve) => stub.stdout?.once('data', (chunk: Buffer) => resolve(chunk.toString().trim())));
  registry = `http://127.0.0.1:${port}/`;
}, TIMEOUT);

afterAll(() => {
  stub.kill();
  removeFolders();
});

function makeTarball(folder: string, name: string, version: string, extra: Record<string, unknown> = {}): { tarball: string; sha256: string } {
  const source = join(folder, `${name.replace('/', '-')}-${version}-src`);
  mkdirSync(join(source, 'package'), { recursive: true });
  writeFileSync(join(source, 'package', 'package.json'), JSON.stringify({ name, version, type: 'module', main: 'index.js', ...extra }));
  writeFileSync(join(source, 'package', 'index.js'), 'export const ready = true;\n');
  const tarball = join(folder, `${name.replace(/[@/]/g, '').replace('-', '')}-${version}.tgz`);
  spawnSync('tar', ['-czf', tarball, '-C', source, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  return { tarball, sha256: sha256Of(tarball) };
}

function check(artifacts: readonly { tarball: string; sha256: string }[], extra: Partial<InstallOptions> = {}) {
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
    const result = check([{ tarball: a.tarball, sha256: '0'.repeat(64) }]);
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
    expect(check([a]).lines.join('\n')).toContain('not an exact pin');
  });

  it('an alias of a sibling at a version the given tarball does not satisfy', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '2.0.0');
    const b = makeTarball(folder, '@neburyx-kit/b', '1.0.0', { dependencies: { friendly: 'npm:@neburyx-kit/a@1.0.0' } });
    expect(check([a, b]).exitCode).toBe(1);
    expect(kitRequests()).toEqual([]);
  });
});

describe('what the check refuses after it installs', () => {
  it('a corrupt tarball, removing the scratch workspace', () => {
    const folder = makeFolder('kit-install-tgz-');
    const bad = join(folder, 'corrupt-1.0.0.tgz');
    writeFileSync(bad, 'not a tarball');
    const result = check([{ tarball: bad, sha256: sha256Of(bad) }]);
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

describe('the registry stub', () => {
  it('sees a request for a third-party package the install needs, so its silence about kit packages is meaningful', () => {
    const folder = makeFolder('kit-install-tgz-');
    const a = makeTarball(folder, '@neburyx-kit/a', '1.0.0', { dependencies: { 'zz-not-published': '1.0.0' } });
    const result = check([a]);
    expect(result.exitCode).toBe(1);
    expect(requests.some((url) => url.includes('zz-not-published'))).toBe(true);
    expect(kitRequests()).toEqual([]);
  }, TIMEOUT);
});

describe('the real contracts tarball', () => {
  it('installs with its suite and the Ajv peer, and its third-party graph equals the kit lockfile', () => {
    const out = makeFolder('kit-install-out-');
    const packed = packPackage({ repoRoot: KIT_ROOT, packageDir: 'packages/contracts', outDir: out, schemasDir: 'schemas' });
    const result = checkEmptyWorkspaceInstall({ artifacts: [{ tarball: packed.tarball, sha256: packed.sha256 }], kitLockfile: KIT_LOCKFILE, suite: ['@neburyx-kit/contracts'], offline: true, scratchRoot });
    expect(result.exitCode, result.lines.join('\n')).toBe(0);
    expect(result.lines).toContain('contract suite of @neburyx-kit/contracts: no problems');
    expect(result.lines).toContain(`sha256 ${packed.sha256} @neburyx-kit/contracts`);
    expect(scratchLeft()).toEqual([]);
  }, TIMEOUT);

  it('reports a third-party version taken from the wrong lockfile path', () => {
    const out = makeFolder('kit-install-out-');
    const packed = packPackage({ repoRoot: KIT_ROOT, packageDir: 'packages/contracts', outDir: out, schemasDir: 'schemas' });
    const result = checkEmptyWorkspaceInstall({
      artifacts: [{ tarball: packed.tarball, sha256: packed.sha256 }],
      kitLockfile: KIT_LOCKFILE,
      suite: ['@neburyx-kit/contracts'],
      offline: true,
      scratchRoot,
      afterInstall: ({ workspace }) => {
        const path = join(workspace, 'pnpm-lock.yaml');
        writeFileSync(path, readFileSync(path, 'utf8').replace('\n      json-schema-traverse: 1.0.0', '\n      json-schema-traverse: 0.4.1'));
      },
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('differs from the kit lockfile');
    expect(result.lines.join('\n')).toContain('json-schema-traverse@0.4.1');
  }, TIMEOUT);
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
  });

  it('finds a product package reached through a transitive dependency in a lockfile', () => {
    const lockfile = `lockfileVersion: '9.0'\n\nimporters: {}\n\npackages: {}\n\nsnapshots:\n\n  parent@1.0.0:\n    dependencies:\n      '@neburyx/service': 2.0.0\n\n  '@neburyx/service@2.0.0': {}\n`;
    expect(chainsTo(lockfile, '@neburyx/')).toEqual(['@neburyx/service@2.0.0', 'parent@1.0.0>@neburyx/service@2.0.0']);
  });

  it('checks the real kit lockfile is readable', () => {
    expect(chainsTo(readFileSync(KIT_LOCKFILE, 'utf8'), '@neburyx/')).toEqual([]);
  });
});
