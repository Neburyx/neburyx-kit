import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALLOWLIST_PATH, WORD_LIST_PATH, loadConfiguration, scanMessage, scanStaged, scanText, scanTree } from './scan.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const realRoot = fileURLToPath(new URL('../../../', import.meta.url));
const main = fileURLToPath(new URL('./main.ts', import.meta.url));
const created: string[] = [];

afterEach(() => {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const word = 'gizmo';

function runGit(cwd: string, args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}

function repoWith(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'kit-vocabulary-'));
  created.push(root);
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write(WORD_LIST_PATH, `# list\n${word}\nsplit_word\n`);
  write(ALLOWLIST_PATH, '');
  for (const [path, content] of Object.entries(files)) write(path, content);
  for (const args of [['init', '-q'], ['config', 'user.email', 'a@b.c'], ['config', 'user.name', 'n'], ['add', WORD_LIST_PATH, ALLOWLIST_PATH]]) runGit(root, args);
  return root;
}

describe('scanning text', () => {
  const configuration = { entries: [word], allowed: [{ path: 'docs/ok.md', entry: word }] };

  it('reports file, line and entry', () => {
    expect(scanText('docs/a.md', `x\n${word}`, configuration)).toEqual([{ file: 'docs/a.md', line: 2, entry: word }]);
  });

  it('passes an allowed file and entry', () => {
    expect(scanText('docs/ok.md', word, configuration)).toEqual([]);
  });

  it('exempts the list files and ignored folders', () => {
    for (const path of [WORD_LIST_PATH, ALLOWLIST_PATH, 'pnpm-lock.yaml', 'node_modules/x/readme.md', 'packages/a/dist/index.js']) expect(scanText(path, word, configuration)).toEqual([]);
  });
});

describe('scanning a tree, staged content and a message', () => {
  it('finds a tracked or untracked file that holds a listed word', () => {
    const root = repoWith({ 'notes.md': `see ${word} here` });
    expect(scanTree(root, loadConfiguration(root))).toEqual([{ file: 'notes.md', line: 1, entry: word }]);
  });

  it('passes a clean tree', () => {
    const root = repoWith({ 'notes.md': 'nothing here' });
    expect(scanTree(root, loadConfiguration(root))).toEqual([]);
  });

  it('reads staged content, not the working copy', () => {
    const root = repoWith({ 'notes.md': 'clean' });
    runGit(root, ['add', 'notes.md']);
    writeFileSync(join(root, 'notes.md'), word);
    expect(scanStaged(root, loadConfiguration(root))).toEqual([]);
    runGit(root, ['add', 'notes.md']);
    writeFileSync(join(root, 'notes.md'), 'clean again');
    expect(scanStaged(root, loadConfiguration(root))).toEqual([{ file: 'notes.md', line: 1, entry: word }]);
  });

  it('scans a message', () => {
    const root = repoWith({});
    expect(scanMessage('commit message', `subject\n\nabout ${word}`, loadConfiguration(root))).toEqual([{ file: 'commit message', line: 3, entry: word }]);
    expect(scanMessage('commit message', 'clean', loadConfiguration(root))).toEqual([]);
  });
});

describe('the command line', () => {
  const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [main, ...args], { cwd: root, encoding: 'utf8' });

  it('exits non-zero and prints file, line and word for a tree hit, and zero when clean', () => {
    const dirty = run(repoWith({ 'notes.md': `a ${word}` }));
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain(`notes.md:1 '${word}'`);
    expect(run(repoWith({ 'notes.md': 'a' })).status).toBe(0);
  });

  it('checks a message file', () => {
    const root = repoWith({});
    writeFileSync(join(root, 'MSG'), `about ${word}`);
    expect(run(root, '--message', join(root, 'MSG')).status).toBe(1);
    writeFileSync(join(root, 'MSG'), 'about nothing');
    expect(run(root, '--message', join(root, 'MSG')).status).toBe(0);
  });

  it('refuses an allowlist line without a reason', () => {
    const root = repoWith({ [ALLOWLIST_PATH]: 'notes.md | gizmo\n' });
    expect(run(root).status).toBe(2);
  });
});

describe('the real repo', () => {
  it('passes the scan', () => {
    expect(scanTree(realRoot, loadConfiguration(realRoot))).toEqual([]);
  });
});

describe('file and line coverage', () => {
  it('scans a file whose name needs quoting', () => {
    const root = repoWith({ 'folder/odd "name" é.md': `see ${word}` });
    expect(scanTree(root, loadConfiguration(root))).toEqual([{ file: 'folder/odd "name" é.md', line: 1, entry: word }]);
  });

  it('scans a staged file whose added line starts with plus signs', () => {
    const root = repoWith({ 'notes.md': `clean\n++ ${word} stays visible\n` });
    runGit(root, ['add', 'notes.md']);
    expect(scanStaged(root, loadConfiguration(root))).toEqual([{ file: 'notes.md', line: 2, entry: word }]);
  });

  it('scans a text file above one megabyte', () => {
    const root = repoWith({ 'big.txt': `${'filler line\n'.repeat(120_000)}${word}\n` });
    expect(scanTree(root, loadConfiguration(root))).toEqual([{ file: 'big.txt', line: 120_001, entry: word }]);
  });
});

describe('the configuration', () => {
  it('uses the staged list at commit time, not the working copy', () => {
    const root = repoWith({ 'notes.md': 'about nothing' });
    writeFileSync(join(root, WORD_LIST_PATH), '# emptied in the working copy only\nother_word\n');
    expect(loadConfiguration(root, 'index').entries).toEqual([word, 'split_word']);
    expect(loadConfiguration(root).entries).toEqual(['other_word']);
  });

  it('refuses an empty word list', () => {
    const root = repoWith({ [WORD_LIST_PATH]: '# only a comment\n' });
    expect(() => loadConfiguration(root)).toThrow(/holds no entry/);
  });

  it('refuses unsupported arguments with a non-zero status', () => {
    const root = repoWith({});
    const result = spawnSync(process.execPath, [main, '--unknown'], { cwd: root, encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage:');
  });

  it('refuses an empty word list on the command line', () => {
    const root = repoWith({ [WORD_LIST_PATH]: '# nothing\n' });
    expect(spawnSync(process.execPath, [main], { cwd: root, encoding: 'utf8' }).status).toBe(2);
  });
});

describe('configuration and link handling', () => {
  it('refuses a malformed word list entry', () => {
    const root = repoWith({ [WORD_LIST_PATH]: 'valid_word\nnot valid!\n' });
    expect(() => loadConfiguration(root)).toThrow(/line 2/);
  });

  it('refuses a wildcard allowlist rule', () => {
    const root = repoWith({ [ALLOWLIST_PATH]: 'notes.md | * | a reason\n' });
    expect(() => loadConfiguration(root)).toThrow(/wildcard/);
  });

  it('treats an allowlist that is not staged as absent', () => {
    const root = repoWith({});
    runGit(root, ['rm', '-q', '--cached', '-f', ALLOWLIST_PATH]);
    expect(loadConfiguration(root, 'index').allowed).toEqual([]);
  });

  it('does not open a symbolic link that points outside the checkout', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    created.push(outside);
    writeFileSync(join(outside, 'leak.md'), word);
    const root = repoWith({});
    symlinkSync(join(outside, 'leak.md'), join(root, 'linked.md'));
    expect(scanTree(root, loadConfiguration(root))).toEqual([]);
  });

  it('refuses a word list that is a symbolic link leaving the checkout', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    created.push(outside);
    writeFileSync(join(outside, 'list.txt'), 'gizmo\n');
    const root = repoWith({});
    rmSync(join(root, WORD_LIST_PATH));
    symlinkSync(join(outside, 'list.txt'), join(root, WORD_LIST_PATH));
    expect(() => loadConfiguration(root)).toThrow(/outside the checkout/);
  });

  it('refuses an allowlist that is a symbolic link leaving the checkout', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    created.push(outside);
    writeFileSync(join(outside, 'allow.txt'), '');
    const root = repoWith({});
    rmSync(join(root, ALLOWLIST_PATH));
    symlinkSync(join(outside, 'allow.txt'), join(root, ALLOWLIST_PATH));
    expect(() => loadConfiguration(root)).toThrow(/outside the checkout/);
  });

  it('does not read a tracked file whose parent folder was replaced by a link leaving the checkout', () => {
    const outside = mkdtempSync(join(tmpdir(), 'kit-outside-'));
    created.push(outside);
    writeFileSync(join(outside, 'leak.md'), word);
    const root = repoWith({ 'folder/leak.md': 'clean' });
    runGit(root, ['add', 'folder/leak.md']);
    rmSync(join(root, 'folder'), { recursive: true });
    symlinkSync(outside, join(root, 'folder'));
    expect(scanTree(root, loadConfiguration(root))).toEqual([]);
  });
});
