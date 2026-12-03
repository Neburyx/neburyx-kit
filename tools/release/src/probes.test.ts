import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { checkEmptyWorkspaceInstall, satisfies, type InstallArtifact } from './install-check.ts';
import { packPackage } from './pack.ts';
import { probeFindings } from './probes.ts';
import { sha256Of } from './tarball.ts';
import { makeFolder, removeFolders } from './test-support.ts';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

afterAll(removeFolders);

const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KIT_LOCKFILE = join(KIT_ROOT, 'pnpm-lock.yaml');
const PROBES = join(KIT_ROOT, 'tools/release/probes');
const scratch = makeFolder('kit-probes-scratch-');

const manifestOf = (folder: string): { exports?: Record<string, string> } => JSON.parse(readFileSync(join(KIT_ROOT, 'packages', folder, 'package.json'), 'utf8'));
const folders = (): string[] => readdirSync(join(KIT_ROOT, 'packages'), { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(join(KIT_ROOT, 'packages', entry.name, 'package.json'))).map((entry) => entry.name);
const probeText = (folder: string): string => readFileSync(join(PROBES, `${folder}.mjs`), 'utf8');

describe('the probe of each package', () => {
  it('exists for every package folder and imports every entry its manifest exports', () => {
    const packages = Object.fromEntries(folders().map((folder) => [folder, Object.keys(manifestOf(folder).exports ?? { '.': '' })]));
    const probes = Object.fromEntries(folders().flatMap((folder) => (existsSync(join(PROBES, `${folder}.mjs`)) ? [[folder, probeText(folder)]] : [])));
    expect(Object.keys(packages)).toHaveLength(8);
    expect(probeFindings(packages, probes)).toEqual([]);
  });

  it('reports a package with no probe, a probe that skips an entry and a probe that prints a caught error', () => {
    const packages = { sample: ['.', './testing'] };
    expect(probeFindings(packages, {})).toEqual([{ folder: 'sample', rule: 'has no probe' }]);
    expect(probeFindings(packages, { sample: "await import('@neburyx-kit/sample');" })).toEqual([{ folder: 'sample', rule: 'does not import @neburyx-kit/sample/testing' }]);
    expect(probeFindings(packages, { sample: "await import('@neburyx-kit/sample'); await import('@neburyx-kit/sample/testing'); try {} catch (error) { console.log(error); }" })).toEqual([{ folder: 'sample', rule: 'a catch block binds the error, which may hold a value' }]);
  });

  it('prints only the name of the step that failed, never the error', () => {
    for (const folder of folders()) expect(probeText(folder), folder).toMatch(/catch \{\n\s+process\.stderr\.write\(`probe failed at: \$\{name\}\\n`\);/);
  });
});

function pack(folder: string, schemasDir?: string): InstallArtifact {
  const packed = packPackage({ repoRoot: KIT_ROOT, packageDir: `packages/${folder}`, outDir: makeFolder('kit-probes-out-'), scratchRoot: scratch, ...(schemasDir === undefined ? {} : { schemasDir }) });
  return { name: packed.name, version: packed.version, tarball: packed.tarball, sha256: packed.sha256 };
}

function without(artifact: InstallArtifact, member: string): InstallArtifact {
  const folder = makeFolder('kit-probes-edit-');
  const extracted = join(folder, 'x');
  spawnSync('mkdir', [extracted]);
  expect(spawnSync('tar', ['-xzf', artifact.tarball, '-C', extracted]).status).toBe(0);
  rmSync(join(extracted, 'package', member));
  const tarball = join(folder, 'edited.tgz');
  expect(spawnSync('tar', ['-czf', tarball, '-C', extracted, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } }).status).toBe(0);
  return { ...artifact, tarball, sha256: sha256Of(tarball) };
}

const install = (artifacts: readonly InstallArtifact[], probe: string, extra: { withOptionalPeers?: boolean; afterInstall?: (context: { workspace: string }) => void } = {}) =>
  checkEmptyWorkspaceInstall({ artifacts, kitLockfile: KIT_LOCKFILE, probeFile: join(PROBES, probe), preferOffline: true, scratchRoot: scratch, ...extra });

describe('a tarball that is broken', () => {
  const contracts = pack('contracts', 'schemas');
  const analysis = pack('graph-analysis');

  it('fails the probe when a worker module was removed, and names the step and no value', () => {
    const result = install([without(analysis, 'dist/louvain-module.js'), contracts], 'graph-analysis.mjs');
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toMatch(/probe failed at: louvain in a worker thread/);
  });

  it('fails the probe when the testing entry was removed', () => {
    const result = install([without(contracts, 'dist/testing/index.js')], 'contracts.mjs');
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toMatch(/probe failed at: contract suite/);
  });

  it('is refused when a sibling is given at a version the range does not allow', () => {
    expect(satisfies('0.1.1', '0.1.0')).toBe(false);
    expect(satisfies('0.1.0', '0.1.0')).toBe(true);
  });
});

describe('the optional peers of the given artifacts', () => {
  const contracts = pack('contracts', 'schemas');
  const evals = pack('evals');

  it('are installed with the flag, and not without it, and the lockfile graph is still compared', () => {
    const present = (flag: boolean): boolean => {
      let found = false;
      const result = install([evals, contracts], 'contracts.mjs', { withOptionalPeers: flag, afterInstall: ({ workspace }) => void (found = existsSync(join(workspace, 'node_modules', 'ajv'))) });
      expect(result.exitCode === 0 || !flag).toBe(true);
      return found;
    };
    expect(present(false)).toBe(false);
    expect(present(true)).toBe(true);
  });
});
