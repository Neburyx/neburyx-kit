import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { PackError } from './errors.ts';
import { packPackage } from './pack.ts';
import { sha256Of } from './tarball.ts';

export const EXIT_PASSED = 0;
export const EXIT_FAILED = 1;
export const EXIT_COULD_NOT_RUN = 2;
export const EXIT_AWAITING_REVIEW = 3;

const DIGEST = /\b[0-9a-f]{64}\b/;
const TAG_MESSAGE = 'disposable rehearsal tag';

export interface ReleaseOptions {
  readonly repoRoot: string;
  readonly hooksDir: string;
  readonly packageDir: string;
  readonly schemasDir?: string;
  readonly candidateRef: string;
  readonly tagName: string;
  readonly stateDir: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly write?: (text: string) => void;
}

export interface ResumeOptions {
  readonly stateDir: string;
  readonly reviewFile: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly write?: (text: string) => void;
}

export interface StepRecord {
  readonly name: string;
  readonly exit: number;
  readonly commit?: string;
  readonly sha256?: string;
}

export interface RehearsalRecord {
  package: string;
  commit: string;
  refsScanned: string[];
  steps: StepRecord[];
  outcome: 'awaiting-review' | 'passed' | 'failed';
  failedStep?: string;
  tagDeleted?: boolean;
}

interface RunState {
  readonly repoRoot: string;
  readonly hooksDir: string;
  readonly tagName: string;
  readonly commit: string;
  readonly tarball: string;
  readonly sha256: string;
}

export interface ReleaseResult {
  readonly exitCode: number;
  readonly record: RehearsalRecord;
}

class Stop extends Error {
  readonly exitCode: number;

  constructor(exitCode: number, message: string) {
    super(message);
    this.exitCode = exitCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class Session {
  readonly record: RehearsalRecord;
  private readonly env: NodeJS.ProcessEnv;
  private readonly write: (text: string) => void;
  private readonly recordPath: string;

  constructor(stateDir: string, record: RehearsalRecord, env: NodeJS.ProcessEnv | undefined, write: ((text: string) => void) | undefined) {
    this.record = record;
    this.env = { ...process.env, ...env };
    this.write = write ?? ((text) => void process.stdout.write(text));
    this.recordPath = join(stateDir, 'record.json');
  }

  say(text: string): void {
    this.write(`${text}\n`);
  }

  save(): void {
    writeFileSync(this.recordPath, `${JSON.stringify(this.record, null, 2)}\n`);
  }

  step(name: string, exit: number, details: { commit?: string; sha256?: string } = {}): void {
    this.record.steps.push({ name, exit, ...details });
    this.save();
  }

  exec(name: string, command: string, args: readonly string[], cwd: string, options: { forward?: boolean; details?: { commit?: string; sha256?: string } } = {}): string {
    const result = spawnSync(command, [...args], { cwd, encoding: 'utf8', env: this.env });
    const exit = result.error === undefined ? (result.status ?? 1) : EXIT_COULD_NOT_RUN;
    this.step(name, exit, options.details);
    if (options.forward === true) this.write(`${result.stdout}${result.stderr}`);
    if (exit !== 0) throw new Stop(exit === EXIT_COULD_NOT_RUN ? EXIT_COULD_NOT_RUN : EXIT_FAILED, `the step ${name} exited ${exit}`);
    return `${result.stdout}${result.stderr}`;
  }

  git(cwd: string, args: readonly string[]): { exit: number; output: string } {
    const result = spawnSync('git', [...args], { cwd, encoding: 'utf8', env: this.env });
    return { exit: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
  }
}

function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function requireDigest(session: Session, step: string, output: string, expected: string): void {
  const reported = DIGEST.exec(output)?.[0];
  if (reported === expected) return;
  session.step(`${step}-digest`, EXIT_FAILED);
  throw new Stop(EXIT_FAILED, `the step ${step} did not report the digest of the tarball`);
}

function requireUnchanged(session: Session, step: string, tarball: string, expected: string): void {
  if (sha256Of(tarball) !== expected) {
    session.step(`${step}-digest`, EXIT_FAILED);
    throw new Stop(EXIT_FAILED, `the tarball changed before the step ${step}`);
  }
}

function finish(session: Session, outcome: RehearsalRecord['outcome'], exitCode: number, failedStep?: string): ReleaseResult {
  session.record.outcome = outcome;
  if (failedStep !== undefined) session.record.failedStep = failedStep;
  session.save();
  return { exitCode, record: session.record };
}

function failedStepOf(session: Session, exitCode: number): string | undefined {
  const failed = session.record.steps.find((step) => step.exit !== 0)?.name;
  if (failed !== undefined || exitCode === EXIT_PASSED) return failed;
  session.step('preflight', exitCode);
  return 'preflight';
}

function candidateCommit(session: Session, repoRoot: string, candidateRef: string): string {
  const ref = candidateRef.startsWith('refs/') ? candidateRef : `refs/heads/${candidateRef}`;
  const head = session.git(repoRoot, ['rev-parse', 'HEAD']);
  const candidate = session.git(repoRoot, ['rev-parse', '--verify', '-q', ref]);
  if (head.exit !== 0 || candidate.exit !== 0) throw new Stop(EXIT_COULD_NOT_RUN, 'the candidate ref or HEAD cannot be read');
  if (head.output.trim() !== candidate.output.trim()) throw new Stop(EXIT_FAILED, 'the candidate ref is not at the commit being released');
  if (session.git(repoRoot, ['status', '--porcelain']).output.trim() !== '') throw new Stop(EXIT_FAILED, 'the tree is not clean');
  return head.output.trim();
}

function scannedMirror(session: Session, repoRoot: string, stateDir: string, candidateRef: string): string {
  const mirror = join(stateDir, 'mirror.git');
  rmSync(mirror, { recursive: true, force: true });
  const ref = candidateRef.startsWith('refs/') ? candidateRef : `refs/heads/${candidateRef}`;
  session.exec('mirror', 'git', ['clone', '-q', '--mirror', repoRoot, mirror], stateDir);
  const listed = session.git(mirror, ['for-each-ref', '--format=%(refname)']).output.split('\n').filter((line) => line !== '');
  for (const name of listed) if (name !== ref) session.git(mirror, ['update-ref', '-d', name]);
  session.record.refsScanned = session.git(mirror, ['for-each-ref', '--format=%(refname)']).output.split('\n').filter((line) => line !== '');
  return mirror;
}

export function startRelease(options: ReleaseOptions): ReleaseResult {
  const repoRoot = resolve(options.repoRoot);
  const stateDir = resolve(options.stateDir);
  const hooksDir = resolve(options.hooksDir);
  const record: RehearsalRecord = { package: options.packageDir, commit: '', refsScanned: [], steps: [], outcome: 'failed' };
  mkdirSync(stateDir, { recursive: true });
  const session = new Session(stateDir, record, options.env, options.write);
  try {
    if (!relative(repoRoot, stateDir).startsWith('..')) throw new Stop(EXIT_COULD_NOT_RUN, 'the state folder must be outside the repository');
    for (const script of ['scan-history.sh', 'scan-archive.sh', 'scan-tag.sh']) if (!existsSync(join(hooksDir, script))) throw new Stop(EXIT_COULD_NOT_RUN, `the hooks folder lacks ${script}`);
    if (session.git(repoRoot, ['tag', '-l', options.tagName]).output.trim() !== '') throw new Stop(EXIT_FAILED, 'a tag of that name already exists');
    const commit = candidateCommit(session, repoRoot, options.candidateRef);
    record.commit = commit;
    session.exec('install', 'pnpm', ['install', '--frozen-lockfile'], repoRoot);
    session.exec('licences', 'pnpm', ['check:licences'], repoRoot);
    const packed = packOrStop(session, { repoRoot, packageDir: options.packageDir, outDir: join(stateDir, 'out'), schemasDir: options.schemasDir, env: options.env });
    session.step('pack', 0, { commit, sha256: packed.sha256 });
    const mirror = scannedMirror(session, repoRoot, stateDir, options.candidateRef);
    session.exec('history-scan', 'sh', [join(hooksDir, 'scan-history.sh'), '--repo', mirror, '--profile', 'library', '--commit', commit], repoRoot, { forward: true, details: { commit } });
    rmSync(mirror, { recursive: true, force: true });
    requireUnchanged(session, 'archive-scan', packed.tarball, packed.sha256);
    const archive = session.exec('archive-scan', 'sh', [join(hooksDir, 'scan-archive.sh'), '--sha256', packed.sha256, packed.tarball], repoRoot, { forward: true, details: { sha256: packed.sha256 } });
    requireDigest(session, 'archive-scan', archive, packed.sha256);
    requireUnchanged(session, 'licence-archive', packed.tarball, packed.sha256);
    const licences = session.exec('licence-archive', 'pnpm', ['check:licences', '--archive', packed.tarball], repoRoot, { details: { sha256: packed.sha256 } });
    requireDigest(session, 'licence-archive', licences, packed.sha256);
    requireUnchanged(session, 'review-gate', packed.tarball, packed.sha256);
    const state: RunState = { repoRoot, hooksDir, tagName: options.tagName, commit, tarball: packed.tarball, sha256: packed.sha256 };
    writeFileSync(join(stateDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
    session.say('awaiting review: read the tarball member list and packing inputs, write the review file, then resume');
    return finish(session, 'awaiting-review', EXIT_AWAITING_REVIEW);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    session.say(error.message);
    return finish(session, 'failed', error.exitCode, failedStepOf(session, error.exitCode));
  }
}

function packOrStop(session: Session, options: Parameters<typeof packPackage>[0]): ReturnType<typeof packPackage> {
  try {
    return packPackage(options);
  } catch (error) {
    if (!(error instanceof PackError)) throw error;
    session.step('pack', EXIT_FAILED);
    throw new Stop(EXIT_FAILED, `the pack failed at the step ${error.step}`);
  }
}

function readRecord(stateDir: string): RehearsalRecord {
  const saved = readJsonFile(join(stateDir, 'record.json'));
  if (!isRecord(saved) || typeof saved.package !== 'string' || typeof saved.commit !== 'string' || !Array.isArray(saved.refsScanned) || !Array.isArray(saved.steps)) throw new Stop(EXIT_COULD_NOT_RUN, 'the record is unreadable');
  const steps: StepRecord[] = saved.steps.filter(isRecord).flatMap((step) => (typeof step.name === 'string' && typeof step.exit === 'number' ? [{ name: step.name, exit: step.exit, ...(typeof step.commit === 'string' ? { commit: step.commit } : {}), ...(typeof step.sha256 === 'string' ? { sha256: step.sha256 } : {}) }] : []));
  return { package: saved.package, commit: saved.commit, refsScanned: saved.refsScanned.filter((ref): ref is string => typeof ref === 'string'), steps, outcome: 'awaiting-review' };
}

function readState(stateDir: string): RunState {
  const parsed = readJsonFile(join(stateDir, 'state.json'));
  if (!isRecord(parsed)) throw new Stop(EXIT_COULD_NOT_RUN, 'the state file is unreadable');
  const { repoRoot, hooksDir, tagName, commit, tarball, sha256 } = parsed;
  if (typeof repoRoot !== 'string' || typeof hooksDir !== 'string' || typeof tagName !== 'string' || typeof commit !== 'string' || typeof tarball !== 'string' || typeof sha256 !== 'string') throw new Stop(EXIT_COULD_NOT_RUN, 'the state file is incomplete');
  return { repoRoot, hooksDir, tagName, commit, tarball, sha256 };
}

function requireCleanReview(file: string, sha256: string): void {
  let parsed: unknown;
  try {
    parsed = readJsonFile(file);
  } catch {
    throw new Stop(EXIT_FAILED, 'the review file is missing or unreadable');
  }
  if (!isRecord(parsed)) throw new Stop(EXIT_FAILED, 'the review file is not an object');
  if (parsed.sha256 !== sha256) throw new Stop(EXIT_FAILED, 'the review is not for this tarball');
  if (parsed.result !== 'clean') throw new Stop(EXIT_FAILED, 'the review result is not clean');
  for (const field of ['reader', 'date']) if (typeof parsed[field] !== 'string' || parsed[field] === '') throw new Stop(EXIT_FAILED, `the review names no ${field}`);
}

export function resumeRelease(options: ResumeOptions): ReleaseResult {
  const stateDir = resolve(options.stateDir);
  let record: RehearsalRecord;
  try {
    record = readRecord(stateDir);
  } catch {
    const unreadable: RehearsalRecord = { package: '', commit: '', refsScanned: [], steps: [{ name: 'state', exit: EXIT_COULD_NOT_RUN }], outcome: 'failed', failedStep: 'state' };
    (options.write ?? ((text: string) => void process.stdout.write(text)))('the state folder holds no readable record\n');
    return { exitCode: EXIT_COULD_NOT_RUN, record: unreadable };
  }
  const session = new Session(stateDir, record, options.env, options.write);
  let tagCreated = false;
  let state: RunState | undefined;
  try {
    state = readState(stateDir);
    const current = session.git(state.repoRoot, ['rev-parse', 'HEAD']).output.trim();
    if (current !== state.commit) throw new Stop(EXIT_FAILED, 'HEAD is not the commit that was checked');
    requireUnchanged(session, 'review-gate', state.tarball, state.sha256);
    try {
      requireCleanReview(resolve(options.reviewFile), state.sha256);
    } catch (error) {
      session.step('review', EXIT_FAILED);
      throw error;
    }
    session.step('review', 0, { sha256: state.sha256 });
    if (session.git(state.repoRoot, ['tag', '-l', state.tagName]).output.trim() !== '') throw new Stop(EXIT_FAILED, 'a tag of that name already exists');
    requireUnchanged(session, 'tag', state.tarball, state.sha256);
    session.exec('tag', 'git', ['tag', '-a', state.tagName, '-m', TAG_MESSAGE, state.commit], state.repoRoot, { details: { commit: state.commit } });
    tagCreated = true;
    session.exec('tag-scan', 'sh', [join(state.hooksDir, 'scan-tag.sh'), '--repo', state.repoRoot, state.tagName], state.repoRoot, { forward: true, details: { commit: state.commit } });
    return finalize(session, tagCreated, state, undefined);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    session.say(error.message);
    return finalize(session, tagCreated, state, error);
  }
}

function finalize(session: Session, tagCreated: boolean, state: RunState | undefined, stop: Stop | undefined): ReleaseResult {
  let exitCode = stop?.exitCode ?? EXIT_PASSED;
  if (tagCreated && state !== undefined) {
    const deleted = session.git(state.repoRoot, ['tag', '-d', state.tagName]);
    const gone = deleted.exit === 0 && session.git(state.repoRoot, ['tag', '-l', state.tagName]).output.trim() === '';
    session.record.tagDeleted = gone;
    session.step('tag-cleanup', gone ? 0 : EXIT_FAILED);
    if (!gone) {
      session.say('the disposable tag could not be deleted');
      exitCode = EXIT_FAILED;
    }
  }
  return finish(session, exitCode === EXIT_PASSED ? 'passed' : 'failed', exitCode, failedStepOf(session, exitCode));
}
