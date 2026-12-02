import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { commitCount, createDisposableRepo, git, install, KIT_ROOT, makeTemporaryFolder, mustGit, seedCommit, stageFile } from './disposable.ts';

export interface CaseResult {
  readonly name: string;
  readonly group: 'main' | 'further';
  readonly passed: boolean;
  readonly detail: string;
}

const PRIVATE_DIAGNOSTIC = 'private wording found';
const VOCABULARY_DIAGNOSTIC = '[domain-vocabulary]';
const assembled = (...parts: string[]): string => parts.join('');
const privateIdSample = (): string => assembled('E', 'P', '-', '12');
const furtherFamilySample = (): string => assembled('F', 'E', '-', '7');
const privateBranchSample = (): string => assembled('e', 'p', '-', '12', '-work');

function domainWord(): string {
  const list = readFileSync(join(KIT_ROOT, 'config/domain-words.txt'), 'utf8');
  return list.split('\n').find((line) => line.trim() !== '' && !line.startsWith('#') && !line.includes('_')) ?? '';
}

function readPrivatePath(): string {
  return git(KIT_ROOT, ['config', '--local', '--get', 'neburyx-kit.privateHooksPath']).output.trim();
}

interface Prepared {
  readonly root: string;
}

function prepare(privatePath: string): Prepared {
  const root = createDisposableRepo();
  writeFileSync(join(root, 'README.md'), 'seed\n');
  seedCommit(root);
  const installed = install(root, privatePath);
  if (installed.status !== 0) throw new Error(`install failed: ${installed.output}`);
  return { root };
}

function refused(root: string, stageTag: string, diagnostic: string, before: number, outcome: { status: number; output: string }): { passed: boolean; detail: string } {
  const ok = outcome.status !== 0 && outcome.output.includes(stageTag) && outcome.output.includes(diagnostic) && commitCount(root) === before;
  return { passed: ok, detail: ok ? 'refused by the expected stage, no commit created' : `status ${outcome.status}, commits ${commitCount(root)} (was ${before}), output: ${outcome.output.trim().slice(0, 300)}` };
}

function commit(root: string, message: string): { status: number; output: string } {
  return git(root, ['commit', '-q', '-m', message]);
}

export function runCases(): CaseResult[] {
  const privatePath = readPrivatePath();
  const results: CaseResult[] = [];
  const add = (name: string, group: CaseResult['group'], body: () => { passed: boolean; detail: string }): void => {
    try {
      results.push({ name, group, ...body() });
    } catch (error) {
      results.push({ name, group, passed: false, detail: error instanceof Error ? error.message : String(error) });
    }
  };

  add('a staged private ID is refused by the pre-commit stage', 'main', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', `see ${privateIdSample()}\n`);
    return refused(root, 'neburyx-kit pre-commit: the private hooks refused', PRIVATE_DIAGNOSTIC, commitCount(root), commit(root, 'add note'));
  });

  add('a staged domain word is refused by the vocabulary stage', 'main', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', `about the ${domainWord()}\n`);
    return refused(root, 'neburyx-kit pre-commit: the vocabulary check refused', VOCABULARY_DIAGNOSTIC, commitCount(root), commit(root, 'add note'));
  });

  add('the decision follows the staged content, not the working copy', 'main', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', 'clean\n');
    writeFileSync(join(root, 'note.md'), `about the ${domainWord()}\n`);
    const accepted = commit(root, 'add note');
    if (accepted.status !== 0) return { passed: false, detail: `a clean staged file was refused: ${accepted.output}` };
    stageFile(root, 'other.md', `about the ${domainWord()}\n`);
    writeFileSync(join(root, 'other.md'), 'clean again\n');
    return refused(root, 'neburyx-kit pre-commit: the vocabulary check refused', VOCABULARY_DIAGNOSTIC, commitCount(root), commit(root, 'add other'));
  });

  add('a private ID in a commit message is refused by the commit-msg stage', 'main', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', 'clean\n');
    return refused(root, 'neburyx-kit commit-msg: the private hooks refused', PRIVATE_DIAGNOSTIC, commitCount(root), commit(root, `work on ${privateIdSample()}`));
  });

  add('a domain word in a commit message is refused by the commit-msg stage', 'main', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', 'clean\n');
    return refused(root, 'neburyx-kit commit-msg: the vocabulary check refused', VOCABULARY_DIAGNOSTIC, commitCount(root), commit(root, `about the ${domainWord()}`));
  });

  add('a clean file and a clean message commit', 'main', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', 'clean\n');
    const before = commitCount(root);
    const outcome = commit(root, 'add a clean note');
    const ok = outcome.status === 0 && commitCount(root) === before + 1;
    return { passed: ok, detail: ok ? 'committed' : outcome.output.trim().slice(0, 300) };
  });

  add('a private-ID branch is refused by pre-push and a clean branch pushes', 'main', () => {
    const { root } = prepare(privatePath);
    const remote = makeTemporaryFolder('kit-hooks-remote-');
    const initialised = spawnSync('git', ['init', '-q', '--bare', remote]);
    if (initialised.status !== 0) throw new Error('cannot create the bare remote');
    mustGit(root, ['remote', 'add', 'origin', remote]);
    mustGit(root, ['branch', privateBranchSample()]);
    const refusedPush = git(root, ['push', 'origin', privateBranchSample()]);
    const afterRefused = git(remote, ['for-each-ref', '--format=%(refname)']);
    mustGit(root, ['branch', 'work']);
    const cleanPush = git(root, ['push', 'origin', 'work']);
    const afterClean = git(remote, ['for-each-ref', '--format=%(refname)']);
    const ok =
      refusedPush.status !== 0 &&
      refusedPush.output.includes('neburyx-kit pre-push: the private hooks refused') &&
      refusedPush.output.includes(PRIVATE_DIAGNOSTIC) &&
      afterRefused.status === 0 &&
      afterRefused.output.trim() === '' &&
      cleanPush.status === 0 &&
      afterClean.status === 0 &&
      afterClean.output.trim() === 'refs/heads/work';
    return { passed: ok, detail: ok ? 'private branch refused with the remote unchanged, clean branch pushed' : `refused ${refusedPush.status}, remote after refusal "${afterRefused.output.trim()}", clean ${cleanPush.status}, remote after clean "${afterClean.output.trim()}": ${refusedPush.output.trim().slice(0, 200)}` };
  });

  add('an unset private path refuses every stage', 'main', () => {
    const { root } = prepare(privatePath);
    mustGit(root, ['config', '--local', '--unset', 'neburyx-kit.privateHooksPath']);
    stageFile(root, 'note.md', 'clean\n');
    return refused(root, 'neburyx-kit pre-commit: the private hooks path is not set', 'run scripts/install-hooks.sh', commitCount(root), commit(root, 'add note'));
  });

  add('a missing private hook file refuses', 'main', () => {
    const { root } = prepare(privatePath);
    mustGit(root, ['config', '--local', 'neburyx-kit.privateHooksPath', join(root, 'no-such-folder')]);
    stageFile(root, 'note.md', 'clean\n');
    return refused(root, 'neburyx-kit pre-commit: the private hooks path is not set or its pre-commit hook is missing', 'run scripts/install-hooks.sh', commitCount(root), commit(root, 'add note'));
  });

  add('a staged identifier of the further private family is refused by the pre-commit stage', 'further', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', `see ${furtherFamilySample()}\n`);
    return refused(root, 'neburyx-kit pre-commit: the private hooks refused', PRIVATE_DIAGNOSTIC, commitCount(root), commit(root, 'add note'));
  });

  add('an identifier of the further private family in a commit message is refused by the commit-msg stage', 'further', () => {
    const { root } = prepare(privatePath);
    stageFile(root, 'note.md', 'clean\n');
    return refused(root, 'neburyx-kit commit-msg: the private hooks refused', PRIVATE_DIAGNOSTIC, commitCount(root), commit(root, `work on ${furtherFamilySample()}`));
  });

  return results;
}
