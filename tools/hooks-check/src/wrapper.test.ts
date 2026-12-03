import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDisposableRepo, git, install, KIT_ROOT, makeTemporaryFolder, mustGit, removeTemporaryFolders } from './disposable.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeTemporaryFolders);

function fakePrivateHooks(exitCode: number): { folder: string; log: string } {
  const folder = makeTemporaryFolder('kit-private-');
  const log = join(folder, 'calls.log');
  for (const stage of ['pre-commit', 'commit-msg', 'pre-push']) {
    writeFileSync(join(folder, stage), `#!/bin/sh\necho "private ${stage} $*" >> "${log}"\ncat >> "${log}.stdin"\nexit ${exitCode}\n`);
    chmodSync(join(folder, stage), 0o755);
  }
  return { folder, log };
}

function repoWithRecordingVocabulary(logPath: string): string {
  const root = createDisposableRepo();
  writeFileSync(join(root, 'record.js'), `require('node:fs').appendFileSync(${JSON.stringify(logPath)}, 'vocabulary ' + process.argv.slice(2).join(' ') + '\\n');\n`);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { 'check:vocabulary': 'node record.js' } }));
  return root;
}

describe('the installer', () => {
  it('sets the repo-local keys only and leaves an isolated global configuration byte-identical', () => {
    const globalFile = join(makeTemporaryFolder('kit-global-'), 'gitconfig');
    const original = '[user]\n\tname = Global Person\n\temail = global@example.invalid\n';
    writeFileSync(globalFile, original);
    const root = createDisposableRepo();
    const { folder } = fakePrivateHooks(0);
    expect(install(root, folder, { GIT_CONFIG_GLOBAL: globalFile }).status).toBe(0);
    expect(mustGit(root, ['config', '--local', '--get', 'core.hooksPath']).trim()).toBe(`${realpathSync(root)}/.githooks`);
    expect(mustGit(root, ['config', '--local', '--get', 'neburyx-kit.privateHooksPath']).trim()).toBe(realpathSync(folder));
    expect(readFileSync(globalFile, 'utf8')).toBe(original);
  });

  it('refuses a folder that lacks a private hook', () => {
    const root = createDisposableRepo();
    expect(install(root, makeTemporaryFolder('kit-empty-')).status).not.toBe(0);
  });

  it('refuses to write settings when git resolves another repository as the root', () => {
    const outer = makeTemporaryFolder('kit-outer-');
    mustGit(outer, ['init', '-q']);
    const nested = join(outer, 'nested');
    mkdirSync(join(nested, 'scripts'), { recursive: true });
    cpSync(join(KIT_ROOT, 'scripts/install-hooks.sh'), join(nested, 'scripts/install-hooks.sh'));
    cpSync(join(KIT_ROOT, '.githooks'), join(nested, '.githooks'), { recursive: true });
    const { folder } = fakePrivateHooks(0);
    const result = install(nested, folder);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('refusing to change another repository');
    expect(git(outer, ['config', '--local', '--get', 'core.hooksPath']).output.trim()).toBe('');
  });

  it('leaves the previous settings intact when a wrapper is not an executable file', () => {
    const root = createDisposableRepo();
    const first = fakePrivateHooks(0).folder;
    expect(install(root, first).status).toBe(0);
    rmSync(join(root, '.githooks/pre-push'));
    mkdirSync(join(root, '.githooks/pre-push'));
    const result = install(root, fakePrivateHooks(0).folder);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('is not an executable file');
    expect(mustGit(root, ['config', '--local', '--get', 'neburyx-kit.privateHooksPath']).trim()).toBe(realpathSync(first));
  });

  it('leaves the previous settings intact when the wrapper helper cannot be read', () => {
    const root = createDisposableRepo();
    const first = fakePrivateHooks(0).folder;
    expect(install(root, first).status).toBe(0);
    chmodSync(join(root, '.githooks/lib.sh'), 0o000);
    const result = install(root, fakePrivateHooks(0).folder);
    chmodSync(join(root, '.githooks/lib.sh'), 0o644);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('lib.sh is missing or not readable');
    expect(mustGit(root, ['config', '--local', '--get', 'neburyx-kit.privateHooksPath']).trim()).toBe(realpathSync(first));
  });

  it('refuses a private hook that is a directory', () => {
    const root = createDisposableRepo();
    const { folder } = fakePrivateHooks(0);
    rmSync(join(folder, 'commit-msg'));
    mkdirSync(join(folder, 'commit-msg'));
    expect(install(root, folder).status).not.toBe(0);
    expect(git(root, ['config', '--local', '--get', 'neburyx-kit.privateHooksPath']).output.trim()).toBe('');
  });

  it('holds no absolute path in the tracked hook files and scripts', () => {
    const found = git(KIT_ROOT, ['grep', '--untracked', '-n', '-E', '(^|[^A-Za-z])/(Users|home)/', '--', '.githooks', 'scripts']);
    expect(found.output.trim()).toBe('');
  });
});

describe('the wrapper hooks', () => {
  it('run the private hook first, then the vocabulary check, passing the message file name to both', () => {
    const { folder, log } = fakePrivateHooks(0);
    const root = repoWithRecordingVocabulary(log);
    expect(install(root, folder).status).toBe(0);
    git(root, ['add', '-A']);
    const messageFile = join(root, 'MESSAGE');
    writeFileSync(messageFile, 'a message\n');
    const result = spawnSync('sh', [join(root, '.githooks/commit-msg'), messageFile], { cwd: root, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([`private commit-msg ${messageFile}`, `vocabulary --message ${messageFile}`]);
  });

  it('run the vocabulary check on staged content after the private pre-commit hook', () => {
    const { folder, log } = fakePrivateHooks(0);
    const root = repoWithRecordingVocabulary(log);
    expect(install(root, folder).status).toBe(0);
    const result = spawnSync('sh', [join(root, '.githooks/pre-commit')], { cwd: root, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['private pre-commit ', 'vocabulary --staged']);
  });

  it('pass the remote, the url and the ref lines of a push to the private hook unchanged', () => {
    const { folder, log } = fakePrivateHooks(0);
    const root = createDisposableRepo();
    expect(install(root, folder).status).toBe(0);
    const refLines = 'refs/heads/work abc refs/heads/work def\n';
    const result = spawnSync('sh', [join(root, '.githooks/pre-push'), 'origin', '/tmp/remote'], { cwd: root, encoding: 'utf8', input: refLines });
    expect(result.status).toBe(0);
    expect(readFileSync(log, 'utf8')).toBe('private pre-push origin /tmp/remote\n');
    expect(readFileSync(`${log}.stdin`, 'utf8')).toBe(refLines);
  });

  it('stop at a refusing private hook without running the vocabulary check', () => {
    const { folder, log } = fakePrivateHooks(1);
    const root = repoWithRecordingVocabulary(log);
    expect(install(root, folder).status).toBe(0);
    const result = spawnSync('sh', [join(root, '.githooks/pre-commit')], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('neburyx-kit pre-commit: the private hooks refused');
    expect(readFileSync(log, 'utf8')).not.toContain('vocabulary');
  });

  it('refuse when the private path key is unset', () => {
    const root = createDisposableRepo();
    for (const stage of ['pre-commit', 'commit-msg', 'pre-push']) {
      const result = spawnSync('sh', [join(root, '.githooks', stage), 'x'], { cwd: root, encoding: 'utf8' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('the private hooks path is not set');
    }
  });
});

describe('the check command', () => {
  function copyWithChecker(): string {
    const root = createDisposableRepo();
    cpSync(join(KIT_ROOT, 'tools/hooks-check'), join(root, 'tools/hooks-check'), { recursive: true });
    return root;
  }

  const runChecker = (root: string) => spawnSync(process.execPath, [join(root, 'tools/hooks-check/src/main.ts')], { cwd: root, encoding: 'utf8' });

  it('says to install when nothing is configured', () => {
    const result = runChecker(copyWithChecker());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('run scripts/install-hooks.sh');
  });

  it('says to install when the configured wrapper path is stale', () => {
    const root = copyWithChecker();
    const { folder } = fakePrivateHooks(0);
    expect(install(root, folder).status).toBe(0);
    mustGit(root, ['config', '--local', 'core.hooksPath', join(root, 'moved')]);
    const result = runChecker(root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("not this repo's .githooks");
    expect(result.stderr).toContain('run scripts/install-hooks.sh');
  });

  it('says to install when the wrapper helper cannot be read', () => {
    const root = copyWithChecker();
    expect(install(root, fakePrivateHooks(0).folder).status).toBe(0);
    chmodSync(join(root, '.githooks/lib.sh'), 0o000);
    const result = runChecker(root);
    chmodSync(join(root, '.githooks/lib.sh'), 0o644);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('lib.sh is missing or not readable');
  });

  it('says to install when a configured private hook is missing', () => {
    const root = copyWithChecker();
    const { folder } = fakePrivateHooks(0);
    expect(install(root, folder).status).toBe(0);
    rmSync(join(folder, 'pre-push'));
    const result = runChecker(root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('the private hook pre-push is missing');
    expect(result.stderr).toContain('run scripts/install-hooks.sh');
  });
});
