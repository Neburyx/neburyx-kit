import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT_AWAITING_REVIEW, EXIT_COULD_NOT_RUN, EXIT_FAILED, EXIT_PASSED, resumeRelease, startRelease, type ReleaseResult } from './release.ts';
import { sha256Of } from './tarball.ts';
import { commitAll, createRepo, createShims, git, makeFolder, removeFolders, syntheticFiles, type Shims } from './test-support.ts';

const TAG = 'zz-test-term-rehearsal';
const TARBALL = 'out/neburyx-kit-sample-1.2.3.tgz';

afterEach(removeFolders);

interface Rehearsal {
  readonly repo: string;
  readonly state: string;
  readonly shims: Shims;
  readonly output: string[];
  readonly environment: (extra?: Record<string, string>) => NodeJS.ProcessEnv;
  readonly start: (extra?: Record<string, string>, tagName?: string) => ReleaseResult;
  readonly resume: (review: string, extra?: Record<string, string>) => ReleaseResult;
  readonly calls: () => string[];
  readonly tarball: string;
}

function rehearsal(): Rehearsal {
  const repo = createRepo(syntheticFiles());
  commitAll(repo);
  const state = makeFolder('kit-release-state-');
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
    start: (extra, tagName = TAG) => startRelease({ repoRoot: repo, hooksDir: shims.hooks, packageDir: 'packages/sample', schemasDir: 'schemas', candidateRef: 'main', tagName, stateDir: state, env: environment(extra), write: (text) => output.push(text) }),
    resume: (review, extra) => resumeRelease({ stateDir: state, reviewFile: review, env: environment(extra), write: (text) => output.push(text) }),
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
