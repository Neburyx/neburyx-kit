import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.ts';
import { createFakeRepo, removeFakeRepos, type FakePackage } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const direct: FakePackage = { name: 'alpha', version: '1.0.0', dependencies: { beta: '2.0.0' } };
const transitive: FakePackage = { name: 'beta', version: '2.0.0', dependencies: { gamma: '3.1.0' } };
const deep: FakePackage = { name: 'gamma', version: '3.1.0' };

describe('the licence check on a synthetic tree', () => {
  it('exits 2 and never 0 when the lockfile is missing', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: null }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('pnpm-lock.yaml is missing');
  });

  it('exits 2 for a lockfile version other than 9.0', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: "lockfileVersion: '6.0'\n\nimporters:\n  .: {}\n" }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('lockfileVersion 6.0');
  });

  it('exits 2 for an unknown top-level section', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: "lockfileVersion: '9.0'\n\nmysterySection:\n  a: b\n\nimporters:\n  .:\n    devDependencies:\n      alpha:\n        specifier: 1.0.0\n        version: 1.0.0\n" }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('mysterySection');
  });

  it('exits 2 for an entry shape the reader does not know', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    devDependencies:\n      alpha: 1.0.0\n\npackages:\n  alpha@1.0.0: {}\n\nsnapshots:\n  alpha@1.0.0: {}\n" }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('importer .');
  });

  it('exits 2 when the lockfile lists packages and no store was installed', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep], noStore: true }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('no installed store');
  });

  it('exits 2 when the install record is missing', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep], modules: null }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('.modules.yaml');
  });

  it('exits 1 naming a missing NOTICE file', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep], notice: null }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('NOTICE: is missing');
  });

  it('exits 1 naming a NOTICE with no third-party section', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep], notice: 'Neburyx Kit\n' }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('NOTICE: has no third-party section');
  });

  it('exits 1 naming a package that has no entry in NOTICE', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep], noticeEntries: ['alpha@1.0.0 | MIT', 'beta@2.0.0 | MIT'] }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('gamma@3.1.0: is in the resolved tree but has no entry in NOTICE');
  });

  it('checks a package that only a dependency of a dependency brings in, like a direct one', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep], noticeEntries: ['alpha@1.0.0 | MIT', 'beta@2.0.0 | MIT'] }));
    expect(result.err).not.toContain('alpha@1.0.0');
    expect(result.err).toContain('gamma@3.1.0');
  });

  it('exits 0 when every package is installed and noticed', () => {
    const result = runCli(createFakeRepo({ packages: [direct, transitive, deep] }));
    expect(result).toEqual({ code: 0, out: 'licence check: 3 packages in the resolved tree\n', err: '' });
  });
});

describe('lockfile shapes the reader must refuse', () => {
  it('exits 2 for a lockfile that holds only a version', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: "lockfileVersion: '9.0'\n" }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('no importer');
  });

  it('exits 2 for a package record that has no snapshot', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    devDependencies:\n      alpha:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages:\n  alpha@1.0.0: {}\n  orphan@1.0.0: {}\n\nsnapshots:\n  alpha@1.0.0: {}\n" }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('orphan@1.0.0 has no snapshot');
  });

  it('reads a package named like an inherited object key without calling it a repeat', () => {
    const lookalike: FakePackage = { name: 'constructor', version: '1.0.0' };
    const result = runCli(createFakeRepo({ packages: [lookalike], importers: { '.': { devDependencies: { constructor: '1.0.0' } } } }));
    expect(result.err).toBe('');
    expect(result).toMatchObject({ code: 0 });
  });
});

describe('record shapes the reader must refuse', () => {
  const lock = (packagesBlock: string, snapshotsBlock: string): string => `lockfileVersion: '9.0'\n\nimporters:\n  .:\n    devDependencies:\n      alpha:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages:\n${packagesBlock}\nsnapshots:\n${snapshotsBlock}`;

  it('exits 2 for a packages entry that is a scalar', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: lock('  alpha@1.0.0: nonsense\n', '  alpha@1.0.0: {}\n') }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('packages entry alpha@1.0.0');
  });

  it('exits 2 for an optional field that is neither true nor false', () => {
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: lock('  alpha@1.0.0: {}\n', '  alpha@1.0.0:\n    optional: maybe\n') }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('optional field');
  });

  it('exits 2 for a package listed in two dependency groups of one importer', () => {
    const text = "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    dependencies:\n      alpha:\n        specifier: 1.0.0\n        version: 1.0.0\n    devDependencies:\n      alpha:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages:\n  alpha@1.0.0: {}\n\nsnapshots:\n  alpha@1.0.0: {}\n";
    const result = runCli(createFakeRepo({ packages: [direct], lockfile: text }));
    expect(result.code).toBe(2);
    expect(result.err).toContain('more than one dependency group');
  });
});

describe('what the command writes', () => {
  it('delivers a large diagnostic to a piped caller in full, with the exit code', () => {
    const script = "import { emit } from './tools/licence-check/src/emit.ts'; emit({ code: 1, out: 'o'.repeat(300000), err: 'e'.repeat(300000) });";
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: resolve(import.meta.dirname, '..', '..', '..'), encoding: 'utf8', maxBuffer: 10_000_000 });
    expect(run.stdout.length).toBe(300000);
    expect(run.stderr.length).toBe(300000);
    expect(run.status).toBe(1);
  });
});
