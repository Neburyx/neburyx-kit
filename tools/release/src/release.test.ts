import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXIT_AWAITING_REVIEW, EXIT_COULD_NOT_RUN, EXIT_FAILED, EXIT_PASSED, resumeRelease, startRelease, type ReleaseResult } from './release.ts';
import { sha256Of } from './tarball.ts';
import { commitAll, createRepo, createShims, git, makeFolder, removeFolders, syntheticFiles, type Shims } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TAG = 'zz-test-term-rehearsal';
const TARBALL = 'out/neburyx-kit-sample-1.2.3.tgz';

afterEach(removeFolders);

interface TagFlags {
  readonly tagMessage?: string;
  readonly keepTag?: boolean;
}

interface Rehearsal {
  readonly repo: string;
  readonly state: string;
  readonly shims: Shims;
  readonly output: string[];
  readonly environment: (extra?: Record<string, string>) => NodeJS.ProcessEnv;
  readonly start: (extra?: Record<string, string>, tagName?: string, flags?: TagFlags) => ReleaseResult;
  readonly resume: (review: string, extra?: Record<string, string>, flags?: TagFlags) => ReleaseResult;
  readonly calls: () => string[];
  readonly tarball: string;
}

function rehearsal(): Rehearsal {
  const repo = createRepo(syntheticFiles());
  commitAll(repo);
  const state = realpathSync(makeFolder('kit-release-state-'));
  const shims = createShims();
  const output: string[] = [];
  const tarball = join(state, TARBALL);
  const environment = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...shims.env, STUB_SWAP_FILE: tarball, ...extra });
  return {
    repo,
    state,
    shims,
    output,
    environment,
    tarball,
    start: (extra, tagName = TAG, flags = {}) => startRelease({ ...flags, repoRoot: repo, hooksDir: shims.hooks, packageDir: 'packages/sample', schemasDir: 'schemas', candidateRef: 'main', tagName, stateDir: state, env: environment(extra), write: (text) => output.push(text) }),
    resume: (review, extra, flags = {}) => resumeRelease({ ...flags, stateDir: state, reviewFile: review, env: environment(extra), write: (text) => output.push(text) }),
    calls: () => readFileSync(shims.log, 'utf8').split('\n').filter((line) => line !== ''),
  };
}

function writeReview(folder: string, fields: Record<string, unknown>): string {
  const path = join(folder, `review-${Object.keys(fields).join('-')}.json`);
  writeFileSync(path, JSON.stringify(fields));
  return path;
}

function cleanReview(run: Rehearsal, overrides: Record<string, unknown> = {}): string {
  return writeReview(run.state, { result: 'clean', sha256: sha256Of(run.tarball), reader: 'A. Reader', date: '2026-12-02', ...overrides });
}

function tags(repo: string): string {
  return git(repo, ['tag', '-l']).trim();
}

function created(calls: readonly string[]): boolean {
  return calls.some((call) => call.startsWith('git tag -a'));
}

function record(run: Rehearsal): { steps: { name: string; exit: number; sha256?: string; commit?: string }[]; failedStep?: string; outcome: string; refsScanned: string[]; tagDeleted?: boolean } {
  return JSON.parse(readFileSync(join(run.state, 'record.json'), 'utf8'));
}

describe('the checks stop at the first failing step', () => {
  const cases: readonly [string, Record<string, string>, string, string][] = [
    ['the frozen install', { STUB_EXIT_INSTALL: '1' }, 'install', 'pnpm check:licences'],
    ['the licence check on the tree', { STUB_EXIT_LICENCES: '1' }, 'licences', 'history '],
    ['the history scan', { STUB_EXIT_HISTORY: '1' }, 'history-scan', 'archive '],
    ['the archive check', { STUB_EXIT_ARCHIVE: '1' }, 'archive-scan', 'pnpm check:licences --archive'],
    ['the licence archive check', { STUB_EXIT_LICENCE_ARCHIVE: '1' }, 'licence-archive', 'git tag -a'],
  ];
  it.each(cases)('after %s fails, no later step runs and no tag is created', (_label, extra, failed, later) => {
    const run = rehearsal();
    const result = run.start(extra);
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.failedStep).toBe(failed);
    expect(run.calls().some((call) => call.startsWith(later))).toBe(false);
    expect(created(run.calls())).toBe(false);
    expect(tags(run.repo)).toBe('');
    expect(existsSync(join(run.state, 'state.json'))).toBe(false);
  });

  it('refuses when the archive check reports another digest than the tarball', () => {
    const run = rehearsal();
    const result = run.start({ STUB_ARCHIVE_DIGEST: '0'.repeat(64) });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.failedStep).toBe('archive-scan-digest');
    expect(created(run.calls())).toBe(false);
  });

  it('refuses when the licence archive check reports another digest', () => {
    const run = rehearsal();
    const result = run.start({ STUB_LICENCE_DIGEST: '1'.repeat(64) });
    expect(result.record.failedStep).toBe('licence-archive-digest');
    expect(created(run.calls())).toBe(false);
  });
});

describe('a replaced tarball', () => {
  it.each(['history', 'archive', 'licence-archive'])('is refused when it changes during the %s step', (at) => {
    const run = rehearsal();
    const result = run.start({ STUB_SWAP_AT: at });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.failedStep).toMatch(/-digest$/);
    expect(created(run.calls())).toBe(false);
    expect(existsSync(join(run.state, 'state.json'))).toBe(false);
  });

  it('is refused when it changes between the pause and the resume', () => {
    const run = rehearsal();
    expect(run.start().exitCode).toBe(EXIT_AWAITING_REVIEW);
    const review = cleanReview(run);
    appendFileSync(run.tarball, 'x');
    const result = run.resume(review);
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(created(run.calls())).toBe(false);
    expect(tags(run.repo)).toBe('');
  });
});

describe('the review gate', () => {
  it('pauses with exit 3 after the checks and saves the verified tarball and commit', () => {
    const run = rehearsal();
    const result = run.start();
    expect(result.exitCode).toBe(EXIT_AWAITING_REVIEW);
    const state = JSON.parse(readFileSync(join(run.state, 'state.json'), 'utf8'));
    expect(state).toMatchObject({ commit: git(run.repo, ['rev-parse', 'HEAD']).trim(), sha256: sha256Of(run.tarball) });
    expect(created(run.calls())).toBe(false);
  });

  it.each([
    ['a missing review file', () => join(makeFolder('kit-release-none-'), 'missing.json')],
    ['a review for another tarball', (run: Rehearsal) => cleanReview(run, { sha256: '2'.repeat(64) })],
    ['an adverse result', (run: Rehearsal) => cleanReview(run, { result: 'renamed copy found' })],
    ['a review that names no reader', (run: Rehearsal) => cleanReview(run, { reader: '' })],
  ])('leaves no tag for %s', (_label, make) => {
    const run = rehearsal();
    run.start();
    const result = run.resume(make(run));
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.failedStep).toBe('review');
    expect(created(run.calls())).toBe(false);
    expect(tags(run.repo)).toBe('');
  });

  it('resumes with the same tarball without packing again', () => {
    const run = rehearsal();
    run.start();
    const packs = run.calls().filter((call) => call.startsWith('pnpm pack')).length;
    const digest = sha256Of(run.tarball);
    expect(run.resume(cleanReview(run)).exitCode).toBe(EXIT_PASSED);
    expect(run.calls().filter((call) => call.startsWith('pnpm pack'))).toHaveLength(packs);
    expect(sha256Of(run.tarball)).toBe(digest);
  });
});

describe('the disposable tag', () => {
  it('is created, scanned and deleted, and the record ties the steps to one commit and one digest', () => {
    const run = rehearsal();
    run.start();
    const result = run.resume(cleanReview(run));
    expect(result.exitCode).toBe(EXIT_PASSED);
    expect(tags(run.repo)).toBe('');
    const saved = record(run);
    expect(saved.outcome).toBe('passed');
    expect(saved.tagDeleted).toBe(true);
    expect(saved.steps.map((step) => step.name)).toEqual(['install', 'licences', 'pack', 'mirror', 'history-scan', 'archive-scan', 'licence-archive', 'review', 'tag', 'tag-scan', 'tag-cleanup']);
    expect(saved.steps.every((step) => step.exit === 0)).toBe(true);
    const digests = new Set(saved.steps.map((step) => step.sha256).filter((digest) => digest !== undefined));
    expect(digests).toEqual(new Set([sha256Of(run.tarball)]));
    expect(new Set(saved.steps.map((step) => step.commit).filter((commit) => commit !== undefined))).toEqual(new Set([git(run.repo, ['rev-parse', 'HEAD']).trim()]));
    expect(saved.refsScanned).toEqual(['refs/heads/main']);
  });

  it.each([
    ['a finding', '1', EXIT_FAILED],
    ['a scan that could not finish', '2', EXIT_COULD_NOT_RUN],
  ])('is deleted when the tag scan reports %s', (_label, code, exitCode) => {
    const run = rehearsal();
    run.start();
    const result = run.resume(cleanReview(run), { STUB_EXIT_TAG: code });
    expect(result.exitCode).toBe(exitCode);
    expect(result.record.failedStep).toBe('tag-scan');
    expect(result.record.tagDeleted).toBe(true);
    expect(tags(run.repo)).toBe('');
  });

  it('refuses a tag name that already exists before running any step', () => {
    const run = rehearsal();
    git(run.repo, ['tag', TAG]);
    const result = run.start();
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(run.calls().some((call) => call.startsWith('pnpm'))).toBe(false);
    expect(git(run.repo, ['tag', '-l']).trim()).toBe(TAG);
  });

  it('records and fails when the tag cannot be deleted', () => {
    const run = rehearsal();
    run.start();
    const result = run.resume(cleanReview(run), { STUB_FAIL_TAG_DELETE: '1' });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.tagDeleted).toBe(false);
    expect(result.record.steps.at(-1)).toMatchObject({ name: 'tag-cleanup', exit: EXIT_FAILED });
  });
});

describe('a kept tag', () => {
  const real = { tagMessage: 'sample 1.2.3', keepTag: true } as const;
  const tagText = (run: Rehearsal): string => git(run.repo, ['for-each-ref', '--format=%(objecttype) %(contents:subject) %(*objectname)', `refs/tags/${TAG}`]).trim();

  it('is kept with the given message on the scanned commit, and the record names the tag object and has no cleanup', () => {
    const run = rehearsal();
    run.start(undefined, TAG, real);
    const result = run.resume(cleanReview(run));
    expect(result.exitCode).toBe(EXIT_PASSED);
    expect(tagText(run)).toBe(`tag sample 1.2.3 ${git(run.repo, ['rev-parse', 'HEAD']).trim()}`);
    const saved = record(run);
    expect(saved.steps.map((step) => step.name)).toEqual(['install', 'licences', 'pack', 'mirror', 'history-scan', 'archive-scan', 'licence-archive', 'review', 'tag', 'tag-scan', 'tag-kept']);
    expect(saved.steps.at(-1)).toMatchObject({ name: 'tag-kept', exit: 0, tagObject: git(run.repo, ['rev-parse', `refs/tags/${TAG}`]).trim() });
    expect(saved.tagDeleted).toBeUndefined();
    expect(result.record.tagKept).toBe(true);
  });

  it.each([
    ['a finding', '1', EXIT_FAILED],
    ['a scan that could not finish', '2', EXIT_COULD_NOT_RUN],
  ])('is deleted when the tag scan reports %s', (_label, code, exitCode) => {
    const run = rehearsal();
    run.start(undefined, TAG, real);
    const result = run.resume(cleanReview(run), { STUB_EXIT_TAG: code });
    expect(result.exitCode).toBe(exitCode);
    expect(result.record.tagDeleted).toBe(true);
    expect(result.record.tagKept).toBeUndefined();
    expect(tags(run.repo)).toBe('');
  });

  it.each([
    ['a different message', { tagMessage: 'other' }],
    ['no keep flag given as false', { keepTag: false }],
  ])('is not created when resume is given %s, and the run can still be resumed with the stored flags', (_label, flags) => {
    const run = rehearsal();
    run.start(undefined, TAG, real);
    const refused = run.resume(cleanReview(run), undefined, flags);
    expect(refused.exitCode).toBe(EXIT_FAILED);
    expect(refused.record.failedStep).toBe('flags');
    expect(created(run.calls())).toBe(false);
    expect(tags(run.repo)).toBe('');
    const resumed = run.resume(cleanReview(run));
    expect(resumed.exitCode).toBe(EXIT_PASSED);
    expect(tags(run.repo)).toBe(TAG);
    expect(resumed.record.tagKept).toBe(true);
  });

  it('accepts the same flags on resume and reads them from the state when none are given', () => {
    const run = rehearsal();
    run.start(undefined, TAG, real);
    expect(run.resume(cleanReview(run), undefined, real).exitCode).toBe(EXIT_PASSED);
    expect(tags(run.repo)).toBe(TAG);
  });

  it.each([['an empty message', ' '], ['a message with a line break', 'a\nb'], ['a message over the limit', 'x'.repeat(201)]])('refuses %s before any step', (_label, tagMessage) => {
    const run = rehearsal();
    const result = run.start(undefined, TAG, { tagMessage, keepTag: true });
    expect(result.exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(run.calls().some((call) => call.startsWith('pnpm'))).toBe(false);
  });

  it('refuses a kept tag with no message of its own before any step', () => {
    const run = rehearsal();
    const result = run.start(undefined, TAG, { keepTag: true });
    expect(result.exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(run.calls().some((call) => call.startsWith('pnpm'))).toBe(false);
  });
});

describe('the command line', () => {
  const main = fileURLToPath(new URL('./release-main.ts', import.meta.url));
  const call = (...args: string[]): { status: number | null; stderr: string } => {
    const result = spawnSync(process.execPath, [main, ...args], { encoding: 'utf8' });
    return { status: result.status, stderr: result.stderr };
  };
  const run = ['run', '--hooks', 'h', '--package', 'p', '--candidate-ref', 'main', '--tag', 't', '--state', 's'];
  const resume = ['resume', '--state', 's', '--review', 'r'];

  it.each([
    ['run with a tag message and no value', [...run, '--tag-message']],
    ['run with a tag message that looks like a flag', [...run, '--tag-message', '--keep-tag']],
    ['run with a kept tag and no message', [...run, '--keep-tag']],
    ['run with a flag value that looks like a flag', ['run', '--hooks', '--package', 'p', '--candidate-ref', 'main', '--tag', 't', '--state', 's']],
    ['resume with a tag message and no value', [...resume, '--tag-message']],
    ['resume with a tag message that looks like a flag', [...resume, '--tag-message', '--keep-tag']],
  ])('refuses %s with the usage text', (_label, args) => {
    const result = call(...args);
    expect(result.status).toBe(EXIT_COULD_NOT_RUN);
    expect(result.stderr).toContain('usage:');
  });
});

describe('the commands the runner runs', () => {
  it('give each hook its repository, commit, digest and artifact', () => {
    const run = rehearsal();
    run.start();
    run.resume(cleanReview(run));
    const digest = sha256Of(run.tarball);
    const commit = git(run.repo, ['rev-parse', 'HEAD']).trim();
    const calls = run.calls();
    expect(calls.find((call) => call.startsWith('history '))).toMatch(new RegExp(`^history --repo \\S+mirror\\.git --profile library --commit ${commit}$`));
    expect(calls).toContain(`archive --sha256 ${digest} ${run.tarball}`);
    expect(calls).toContain(`pnpm check:licences --archive ${run.tarball}`);
    expect(calls).toContain(`tag-scan --repo ${run.repo} ${TAG}`);
    expect(calls).toContain('pnpm install --frozen-lockfile');
  });
});

describe('what the runner refuses to start from', () => {
  it('a dirty tree', () => {
    const run = rehearsal();
    writeFileSync(join(run.repo, 'LICENSE'), 'changed\n');
    expect(run.start().exitCode).toBe(EXIT_FAILED);
    expect(run.calls().some((call) => call.startsWith('pnpm'))).toBe(false);
  });

  it('a candidate ref that is not at HEAD', () => {
    const run = rehearsal();
    git(run.repo, ['branch', 'other']);
    git(run.repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'next']);
    const result = startRelease({ repoRoot: run.repo, hooksDir: run.shims.hooks, packageDir: 'packages/sample', schemasDir: 'schemas', candidateRef: 'other', tagName: TAG, stateDir: run.state, env: run.environment(), write: () => undefined });
    expect(result.exitCode).toBe(EXIT_FAILED);
  });

  it('a state folder inside the repository and a hooks folder without the scripts', () => {
    const run = rehearsal();
    const inside = startRelease({ repoRoot: run.repo, hooksDir: run.shims.hooks, packageDir: 'packages/sample', candidateRef: 'main', tagName: TAG, stateDir: join(run.repo, 'state'), env: run.environment(), write: () => undefined });
    expect(inside.exitCode).toBe(EXIT_COULD_NOT_RUN);
    const bare = startRelease({ repoRoot: run.repo, hooksDir: makeFolder('kit-release-nohooks-'), packageDir: 'packages/sample', candidateRef: 'main', tagName: TAG, stateDir: run.state, env: run.environment(), write: () => undefined });
    expect(bare.exitCode).toBe(EXIT_COULD_NOT_RUN);
  });
});

describe('nothing is pushed or published', () => {
  it('runs no push, remote update or publish command and leaves a disposable remote untouched', () => {
    const run = rehearsal();
    const remote = makeFolder('kit-release-remote-');
    spawnSync('git', ['init', '-q', '--bare', remote]);
    git(run.repo, ['remote', 'add', 'origin', remote]);
    git(run.repo, ['push', '-q', 'origin', 'main']);
    const before = git(remote, ['for-each-ref']);
    run.start();
    expect(run.resume(cleanReview(run)).exitCode).toBe(EXIT_PASSED);
    const calls = run.calls();
    expect(calls.filter((call) => /^git (push|remote|fetch)\b|publish/.test(call))).toEqual([]);
    expect(calls.some((call) => call.startsWith('pnpm pack'))).toBe(true);
    expect(git(remote, ['for-each-ref'])).toBe(before);
  });
});

describe('what the runner prints and records', () => {
  it('holds neither the tag text nor the hooks folder after a tag finding', () => {
    const run = rehearsal();
    run.start();
    run.resume(cleanReview(run), { STUB_EXIT_TAG: '1' });
    const everything = `${run.output.join('')}${readFileSync(join(run.state, 'record.json'), 'utf8')}`;
    expect(everything).toContain('tag finding');
    expect(everything).not.toContain(TAG);
    expect(everything).not.toContain(run.shims.hooks);
  });
});

describe('the state folder', () => {
  const options = (run: Rehearsal, stateDir: string): Parameters<typeof startRelease>[0] => ({ repoRoot: run.repo, hooksDir: run.shims.hooks, packageDir: 'packages/sample', schemasDir: 'schemas', candidateRef: 'main', tagName: TAG, stateDir, env: run.environment(), write: () => undefined });

  it.each([
    ['inside the repository', (run: Rehearsal) => join(run.repo, 'state')],
    ['a child whose name begins with two dots', (run: Rehearsal) => join(run.repo, '..cache')],
    ['a symlink that points into the repository', (run: Rehearsal) => {
      const link = join(makeFolder('kit-release-link-'), 'state');
      mkdirSync(join(run.repo, 'real-state'));
      symlinkSync(join(run.repo, 'real-state'), link);
      return link;
    }],
  ])('is refused when it is %s, and nothing is written there', (_label, choose) => {
    const run = rehearsal();
    const result = startRelease(options(run, choose(run)));
    expect(result.exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(git(run.repo, ['status', '--porcelain', '--untracked-files=all']).trim()).not.toMatch(/record\.json|state\.json|out\//);
    expect(run.calls()).toEqual([]);
  });

  it('is refused when it already holds files, which stay as they were', () => {
    const run = rehearsal();
    writeFileSync(join(run.state, 'state.json'), 'earlier');
    const result = startRelease(options(run, run.state));
    expect(result.exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(readFileSync(join(run.state, 'state.json'), 'utf8')).toBe('earlier');
    expect(readdirSync(run.state)).toEqual(['state.json']);
  });
});

describe('a resume that does not match one verified run', () => {
  it('is refused after the run was already resumed, and creates no second tag', () => {
    const run = rehearsal();
    run.start();
    const review = cleanReview(run);
    expect(run.resume(review).exitCode).toBe(EXIT_PASSED);
    const result = run.resume(review);
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(run.calls().filter((call) => call.startsWith('git tag -a'))).toHaveLength(1);
  });

  it('is refused when the record and the state file describe different runs', () => {
    const run = rehearsal();
    run.start();
    const review = cleanReview(run);
    const saved = record(run);
    saved.steps = saved.steps.map((step) => (step.name === 'pack' ? { ...step, sha256: '3'.repeat(64) } : step));
    writeFileSync(join(run.state, 'record.json'), JSON.stringify(saved));
    const result = run.resume(review);
    expect(result.exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(created(run.calls())).toBe(false);
  });

  it.each([
    ['a state file that is not JSON', 'not json'],
    ['a state file with the wrong shape', '[]'],
    ['an oversized state file', ' '.repeat(2_000_000)],
  ])('is refused with a controlled exit for %s', (_label, text) => {
    const run = rehearsal();
    run.start();
    const review = cleanReview(run);
    writeFileSync(join(run.state, 'state.json'), text);
    expect(run.resume(review).exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(created(run.calls())).toBe(false);
  });

  it('is refused with exit 1 for an oversized review file', () => {
    const run = rehearsal();
    run.start();
    const review = writeReview(run.state, { padding: ' '.repeat(2_000_000) });
    expect(run.resume(review).exitCode).toBe(EXIT_FAILED);
    expect(created(run.calls())).toBe(false);
  });
});

describe('the tag name', () => {
  it.each(['--delete', 'bad name', 'a..b', 'wild*', ''])('is refused before anything runs when it is %j', (name) => {
    const run = rehearsal();
    const result = run.start({}, name);
    expect(result.exitCode).toBe(EXIT_COULD_NOT_RUN);
    expect(run.calls().some((call) => call.startsWith('pnpm') || call.startsWith('git tag -a'))).toBe(false);
  });

  it('is refused when a tag of exactly that name exists', () => {
    const run = rehearsal();
    git(run.repo, ['tag', TAG]);
    expect(run.start().exitCode).toBe(EXIT_FAILED);
  });

  it('is accepted when only a longer tag name matches it as a pattern', () => {
    const run = rehearsal();
    git(run.repo, ['tag', `${TAG}-extra`]);
    expect(run.start().exitCode).toBe(EXIT_AWAITING_REVIEW);
  });

  it('is removed even when the record cannot be written after the tag is created', () => {
    const run = rehearsal();
    run.start();
    const review = cleanReview(run);
    const file = join(run.state, 'record.json');
    const result = run.resume(review, { STUB_LOCK_FILE: file });
    chmodSync(file, 0o644);
    expect(result.exitCode).not.toBe(EXIT_PASSED);
    expect(tags(run.repo)).toBe('');
  });

  it('leaves a replacement tag alone and fails', () => {
    const run = rehearsal();
    run.start();
    const result = run.resume(cleanReview(run), { STUB_REPLACE_TAG: '1' });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.tagDeleted).toBe(false);
    expect(tags(run.repo)).toBe(TAG);
  });
});

describe('the scanned mirror', () => {
  it('is refused and removed when it cannot be pruned to the candidate ref', () => {
    const run = rehearsal();
    git(run.repo, ['branch', 'extra']);
    const result = run.start({ STUB_FAIL_MIRROR_PRUNE: '1' });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(run.calls().some((call) => call.startsWith('history '))).toBe(false);
    expect(existsSync(join(run.state, 'mirror.git'))).toBe(false);
  });

  it('is refused when the candidate ref in the mirror is not at the recorded commit', () => {
    const run = rehearsal();
    const result = run.start({ STUB_MOVE_MIRROR_REF: '1' });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(run.calls().some((call) => call.startsWith('history '))).toBe(false);
    expect(existsSync(join(run.state, 'mirror.git'))).toBe(false);
  });
});

describe('the digest a check reports', () => {
  it('is read from the labelled line, not from any 64-digit string', () => {
    const run = rehearsal();
    const result = run.start({ STUB_ARCHIVE_BARE: '1' });
    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(result.record.failedStep).toBe('archive-scan-digest');
  });

  it('is refused when a second labelled digest differs', () => {
    const run = rehearsal();
    const result = run.start({ STUB_ARCHIVE_LINE: `SHA-256 ${'4'.repeat(64)}` });
    expect(result.record.failedStep).toBe('archive-scan-digest');
  });
});
