import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PackError } from './errors.ts';
import { packPackage } from './pack.ts';
import { sha256Of } from './tarball.ts';

export const EXIT_PASSED = 0;
export const EXIT_FAILED = 1;
export const EXIT_COULD_NOT_RUN = 2;
export const EXIT_AWAITING_REVIEW = 3;

const TAG_MESSAGE = 'disposable rehearsal tag';
const MAX_TAG_MESSAGE = 200;

export interface ReleaseOptions {
  readonly repoRoot: string;
  readonly hooksDir: string;
  readonly packageDir: string;
  readonly schemasDir?: string;
  readonly candidateRef: string;
  readonly tagName: string;
  /** The annotated tag's message; the rehearsal's message when absent. */
  readonly tagMessage?: string;
  /** Keep the tag when the tag scan passes (a real release); the default deletes it (a rehearsal). */
  readonly keepTag?: boolean;
  readonly stateDir: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly write?: (text: string) => void;
}

export interface ResumeOptions {
  readonly stateDir: string;
  readonly reviewFile: string;
  /** When given, must equal the value stored by `run`. */
  readonly tagMessage?: string;
  readonly keepTag?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly write?: (text: string) => void;
}

export interface StepRecord {
  readonly name: string;
  readonly exit: number;
  readonly commit?: string;
  readonly sha256?: string;
  /** The SHA of the tag object, on the `tag-kept` step. */
  readonly tagObject?: string;
}

export interface RehearsalRecord {
  package: string;
  commit: string;
  refsScanned: string[];
  steps: StepRecord[];
  outcome: 'awaiting-review' | 'passed' | 'failed';
  failedStep?: string;
  tagDeleted?: boolean;
  tagKept?: boolean;
}

interface RunState {
  readonly repoRoot: string;
  readonly hooksDir: string;
  readonly tagName: string;
  readonly tagMessage: string;
  readonly keepTag: boolean;
  readonly commit: string;
  readonly packageName: string;
  readonly packageVersion: string;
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

  step(name: string, exit: number, details: { commit?: string; sha256?: string; tagObject?: string } = {}): void {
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

const MAX_JSON_BYTES = 1_048_576;
const ARCHIVE_DIGEST = /\bSHA-256 ([0-9a-f]{64})\b/g;
const LICENCE_DIGEST = /^sha256 ([0-9a-f]{64}) /gm;

function readJsonFile(path: string, label: string, exitCode: number): unknown {
  try {
    if (statSync(path).size > MAX_JSON_BYTES) throw new Stop(exitCode, `${label} is too large`);
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw new Stop(exitCode, `${label} is missing or unreadable`);
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function realPathOf(path: string): string {
  const missing: string[] = [];
  let existing = resolve(path);
  while (!existsSync(existing)) {
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  return join(realpathSync(existing), ...missing);
}

function requireDigest(session: Session, step: string, output: string, pattern: RegExp, expected: string): void {
  const reported = [...output.matchAll(pattern)].map((match) => match[1]);
  if (reported.length > 0 && reported.every((digest) => digest === expected)) return;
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
  if (exitCode === EXIT_PASSED) return undefined;
  if (failed !== undefined) return failed;
  session.step('preflight', exitCode);
  return 'preflight';
}

function candidateCommit(session: Session, repoRoot: string, candidateRef: string): string {
  const ref = candidateRef.startsWith('refs/') ? candidateRef : `refs/heads/${candidateRef}`;
  const head = session.git(repoRoot, ['rev-parse', 'HEAD']);
  const candidate = session.git(repoRoot, ['rev-parse', '--verify', '-q', ref]);
  if (head.exit !== 0 || candidate.exit !== 0) throw new Stop(EXIT_COULD_NOT_RUN, 'the candidate ref or HEAD cannot be read');
  if (head.output.trim() !== candidate.output.trim()) throw new Stop(EXIT_FAILED, 'the candidate ref is not at the commit being released');
  requireTreeAt(session, repoRoot, head.output.trim());
  return head.output.trim();
}

function requireTreeAt(session: Session, repoRoot: string, commit: string): void {
  if (session.git(repoRoot, ['rev-parse', 'HEAD']).output.trim() !== commit) throw new Stop(EXIT_FAILED, 'HEAD is not the commit being released');
  if (session.git(repoRoot, ['status', '--porcelain']).output.trim() !== '') throw new Stop(EXIT_FAILED, 'the tree is not clean');
}

function requireValidMessage(message: string): void {
  if (message.trim() === '' || message.length > MAX_TAG_MESSAGE || /[\u0000-\u001f\u007f]/u.test(message)) throw new Stop(EXIT_COULD_NOT_RUN, 'the tag message is empty, too long or holds a control character');
}

function requireValidTag(session: Session, repoRoot: string, tagName: string): void {
  if (tagName === '' || tagName.startsWith('-') || session.git(repoRoot, ['check-ref-format', `refs/tags/${tagName}`]).exit !== 0) throw new Stop(EXIT_COULD_NOT_RUN, 'the tag name is not a valid tag name');
  if (session.git(repoRoot, ['rev-parse', '--verify', '-q', `refs/tags/${tagName}`]).exit === 0) throw new Stop(EXIT_FAILED, 'a tag of that name already exists');
}

function scannedMirror(session: Session, repoRoot: string, stateDir: string, candidateRef: string, commit: string): string {
  const mirror = join(stateDir, 'mirror.git');
  rmSync(mirror, { recursive: true, force: true });
  const ref = candidateRef.startsWith('refs/') ? candidateRef : `refs/heads/${candidateRef}`;
  session.exec('mirror', 'git', ['clone', '-q', '--mirror', repoRoot, mirror], stateDir);
  const names = (): string[] => session.git(mirror, ['for-each-ref', '--format=%(refname)']).output.split('\n').filter((line) => line !== '');
  for (const name of names()) if (name !== ref && session.git(mirror, ['update-ref', '-d', name]).exit !== 0) throw new Stop(EXIT_FAILED, 'the mirror could not be pruned to the candidate ref');
  const remaining = names();
  session.record.refsScanned = remaining;
  if (remaining.length !== 1 || remaining[0] !== ref || session.git(mirror, ['rev-parse', '--verify', '-q', ref]).output.trim() !== commit) throw new Stop(EXIT_FAILED, 'the mirror does not hold only the candidate ref at the commit');
  return mirror;
}

function earlyFailure(options: ReleaseOptions, exitCode: number, message: string): ReleaseResult {
  (options.write ?? ((text: string) => void process.stdout.write(text)))(`${message}\n`);
  const record: RehearsalRecord = { package: options.packageDir, commit: '', refsScanned: [], steps: [{ name: 'preflight', exit: exitCode }], outcome: 'failed', failedStep: 'preflight' };
  return { exitCode, record };
}

function checkStateFolder(options: ReleaseOptions, repoRoot: string): string | undefined {
  let stateDir: string;
  try {
    stateDir = realPathOf(options.stateDir);
    if (isInside(realpathSync(repoRoot), stateDir)) return 'the state folder must be outside the repository';
    if (existsSync(stateDir) && readdirSync(stateDir).length > 0) return 'the state folder must be new or empty';
  } catch {
    return 'the state folder or the repository cannot be read';
  }
  return undefined;
}

function toStop(error: unknown): Stop {
  if (error instanceof Stop) return error;
  const code = isRecord(error) && typeof error.code === 'string' ? ` (${error.code})` : '';
  return new Stop(EXIT_COULD_NOT_RUN, `an unexpected error stopped the run${code}`);
}

export function startRelease(options: ReleaseOptions): ReleaseResult {
  const repoRoot = resolve(options.repoRoot);
  const hooksDir = resolve(options.hooksDir);
  const problem = checkStateFolder(options, repoRoot);
  if (problem !== undefined) return earlyFailure(options, EXIT_COULD_NOT_RUN, problem);
  const stateDir = realPathOf(options.stateDir);
  const record: RehearsalRecord = { package: options.packageDir, commit: '', refsScanned: [], steps: [], outcome: 'failed' };
  mkdirSync(stateDir, { recursive: true });
  const session = new Session(stateDir, record, options.env, options.write);
  let stop: Stop | undefined;
  try {
    for (const script of ['scan-history.sh', 'scan-archive.sh', 'scan-tag.sh']) if (!existsSync(join(hooksDir, script))) throw new Stop(EXIT_COULD_NOT_RUN, `the hooks folder lacks ${script}`);
    requireValidTag(session, repoRoot, options.tagName);
    if (options.keepTag === true && options.tagMessage === undefined) throw new Stop(EXIT_COULD_NOT_RUN, 'a kept tag needs its own message');
    const tagMessage = options.tagMessage ?? TAG_MESSAGE;
    requireValidMessage(tagMessage);
    const commit = candidateCommit(session, repoRoot, options.candidateRef);
    record.commit = commit;
    session.exec('install', 'pnpm', ['install', '--frozen-lockfile'], repoRoot);
    session.exec('licences', 'pnpm', ['check:licences'], repoRoot);
    requireTreeAt(session, repoRoot, commit);
    const packed = packOrStop(session, { repoRoot, packageDir: options.packageDir, outDir: join(stateDir, 'out'), schemasDir: options.schemasDir, env: options.env });
    requireTreeAt(session, repoRoot, commit);
    session.step('pack', 0, { commit, sha256: packed.sha256 });
    const mirror = scannedMirror(session, repoRoot, stateDir, options.candidateRef, commit);
    session.exec('history-scan', 'sh', [join(hooksDir, 'scan-history.sh'), '--repo', mirror, '--profile', 'library', '--commit', commit], repoRoot, { forward: true, details: { commit } });
    rmSync(mirror, { recursive: true, force: true });
    requireUnchanged(session, 'archive-scan', packed.tarball, packed.sha256);
    const archive = session.exec('archive-scan', 'sh', [join(hooksDir, 'scan-archive.sh'), '--sha256', packed.sha256, packed.tarball], repoRoot, { forward: true, details: { sha256: packed.sha256 } });
    requireDigest(session, 'archive-scan', archive, ARCHIVE_DIGEST, packed.sha256);
    requireUnchanged(session, 'licence-archive', packed.tarball, packed.sha256);
    const licences = session.exec('licence-archive', 'pnpm', ['check:licences', '--archive', packed.tarball], repoRoot, { details: { sha256: packed.sha256 } });
    requireDigest(session, 'licence-archive', licences, LICENCE_DIGEST, packed.sha256);
    requireUnchanged(session, 'review-gate', packed.tarball, packed.sha256);
    const state: RunState = { repoRoot, hooksDir, tagName: options.tagName, tagMessage, keepTag: options.keepTag === true, commit, packageName: packed.name, packageVersion: packed.version, tarball: packed.tarball, sha256: packed.sha256 };
    writeFileSync(join(stateDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
    session.say('awaiting review: read the tarball member list and packing inputs, write the review file, then resume');
    return finish(session, 'awaiting-review', EXIT_AWAITING_REVIEW);
  } catch (error) {
    stop = toStop(error);
    session.say(stop.message);
  } finally {
    rmSync(join(stateDir, 'mirror.git'), { recursive: true, force: true });
  }
  return finishSafely(session, 'failed', stop.exitCode, failedStepOf(session, stop.exitCode));
}

function finishSafely(session: Session, outcome: RehearsalRecord['outcome'], exitCode: number, failedStep?: string): ReleaseResult {
  try {
    return finish(session, outcome, exitCode, failedStep);
  } catch {
    session.say('the record could not be written');
    return { exitCode: EXIT_COULD_NOT_RUN, record: session.record };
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
  const saved = readJsonFile(join(stateDir, 'record.json'), 'the record', EXIT_COULD_NOT_RUN);
  if (!isRecord(saved) || typeof saved.package !== 'string' || typeof saved.commit !== 'string' || !Array.isArray(saved.refsScanned) || !Array.isArray(saved.steps)) throw new Stop(EXIT_COULD_NOT_RUN, 'the record is unreadable');
  const steps: StepRecord[] = saved.steps.filter(isRecord).flatMap((step) => (typeof step.name === 'string' && typeof step.exit === 'number' ? [{ name: step.name, exit: step.exit, ...(typeof step.commit === 'string' ? { commit: step.commit } : {}), ...(typeof step.sha256 === 'string' ? { sha256: step.sha256 } : {}), ...(typeof step.tagObject === 'string' ? { tagObject: step.tagObject } : {}) }] : []));
  const outcome = saved.outcome === 'passed' || saved.outcome === 'failed' ? saved.outcome : 'awaiting-review';
  return { package: saved.package, commit: saved.commit, refsScanned: saved.refsScanned.filter((ref): ref is string => typeof ref === 'string'), steps, outcome };
}

function readState(stateDir: string): RunState {
  const parsed = readJsonFile(join(stateDir, 'state.json'), 'the state file', EXIT_COULD_NOT_RUN);
  if (!isRecord(parsed)) throw new Stop(EXIT_COULD_NOT_RUN, 'the state file is unreadable');
  const { repoRoot, hooksDir, tagName, tagMessage, keepTag, commit, packageName, packageVersion, tarball, sha256 } = parsed;
  if (typeof packageName !== 'string' || typeof packageVersion !== 'string' || typeof repoRoot !== 'string' || typeof hooksDir !== 'string' || typeof tagName !== 'string' || typeof tagMessage !== 'string' || typeof keepTag !== 'boolean' || typeof commit !== 'string' || typeof tarball !== 'string' || typeof sha256 !== 'string') throw new Stop(EXIT_COULD_NOT_RUN, 'the state file is incomplete');
  return { repoRoot, hooksDir, tagName, tagMessage, keepTag, commit, packageName, packageVersion, tarball, sha256 };
}

function requireConsistent(record: RehearsalRecord, state: RunState): void {
  const packed = record.steps.find((step) => step.name === 'pack');
  const archived = record.steps.find((step) => step.name === 'licence-archive');
  const reached = record.steps.some((step) => step.name === 'tag' || step.name === 'tag-cleanup' || step.name === 'tag-kept');
  if (record.outcome === 'passed' || reached) throw new Stop(EXIT_FAILED, 'this run was already resumed');
  if (record.commit !== state.commit || packed?.sha256 !== state.sha256 || packed.commit !== state.commit || archived?.exit !== 0 || archived.sha256 !== state.sha256) throw new Stop(EXIT_COULD_NOT_RUN, 'the record and the state file do not describe the same verified run');
}

function requireSameFlags(session: Session, state: RunState, options: ResumeOptions): void {
  if ((options.tagMessage !== undefined && options.tagMessage !== state.tagMessage) || (options.keepTag !== undefined && options.keepTag !== state.keepTag)) {
    session.step('flags', EXIT_FAILED);
    throw new Stop(EXIT_FAILED, 'the tag message or keep-tag flag differs from the one stored by run');
  }
}

function requireCleanReview(file: string, sha256: string): void {
  const parsed = readJsonFile(file, 'the review file', EXIT_FAILED);
  if (!isRecord(parsed)) throw new Stop(EXIT_FAILED, 'the review file is not an object');
  if (parsed.sha256 !== sha256) throw new Stop(EXIT_FAILED, 'the review is not for this tarball');
  if (parsed.result !== 'clean') throw new Stop(EXIT_FAILED, 'the review result is not clean');
  for (const field of ['reader', 'date']) if (typeof parsed[field] !== 'string' || parsed[field] === '') throw new Stop(EXIT_FAILED, `the review names no ${field}`);
}

export function resumeRelease(options: ResumeOptions): ReleaseResult {
  const stateDir = resolve(options.stateDir);
  const write = options.write ?? ((text: string) => void process.stdout.write(text));
  let record: RehearsalRecord;
  try {
    record = readRecord(stateDir);
  } catch {
    const unreadable: RehearsalRecord = { package: '', commit: '', refsScanned: [], steps: [{ name: 'state', exit: EXIT_COULD_NOT_RUN }], outcome: 'failed', failedStep: 'state' };
    write('the state folder holds no readable record\n');
    return { exitCode: EXIT_COULD_NOT_RUN, record: unreadable };
  }
  const session = new Session(stateDir, record, options.env, options.write);
  let tagObject: string | undefined;
  let state: RunState | undefined;
  let stop: Stop | undefined;
  try {
    state = readState(stateDir);
    requireConsistent(record, state);
    requireSameFlags(session, state, options);
    requireTreeAt(session, state.repoRoot, state.commit);
    requireUnchanged(session, 'review-gate', state.tarball, state.sha256);
    try {
      requireCleanReview(resolve(options.reviewFile), state.sha256);
    } catch (error) {
      session.step('review', EXIT_FAILED);
      throw error;
    }
    session.step('review', 0, { sha256: state.sha256 });
    requireValidTag(session, state.repoRoot, state.tagName);
    requireUnchanged(session, 'tag', state.tarball, state.sha256);
    const created = session.git(state.repoRoot, ['tag', '-a', '-m', state.tagMessage, '--', state.tagName, state.commit]);
    if (created.exit === 0) tagObject = session.git(state.repoRoot, ['rev-parse', '--verify', '-q', `refs/tags/${state.tagName}`]).output.trim();
    session.step('tag', created.exit === 0 ? 0 : EXIT_FAILED, { commit: state.commit });
    if (created.exit !== 0) throw new Stop(EXIT_FAILED, 'the step tag exited 1');
    session.exec('tag-scan', 'sh', [join(state.hooksDir, 'scan-tag.sh'), '--repo', state.repoRoot, state.tagName], state.repoRoot, { forward: true, details: { commit: state.commit } });
  } catch (error) {
    stop = toStop(error);
    session.say(stop.message);
  }
  return finalize(session, tagObject, state, stop);
}

function deleteOwnTag(session: Session, state: RunState, tagObject: string): boolean {
  const ref = `refs/tags/${state.tagName}`;
  const current = session.git(state.repoRoot, ['rev-parse', '--verify', '-q', ref]);
  if (current.exit !== 0) return true;
  if (current.output.trim() !== tagObject) return false;
  const deleted = session.git(state.repoRoot, ['update-ref', '-d', ref, tagObject]);
  return deleted.exit === 0 && session.git(state.repoRoot, ['rev-parse', '--verify', '-q', ref]).exit !== 0;
}

function finalize(session: Session, tagObject: string | undefined, state: RunState | undefined, stop: Stop | undefined): ReleaseResult {
  let exitCode = stop?.exitCode ?? EXIT_PASSED;
  let cleanup: boolean | undefined;
  let kept = false;
  if (tagObject !== undefined && state !== undefined && state.keepTag && stop === undefined) kept = true;
  else if (tagObject !== undefined && state !== undefined) {
    cleanup = deleteOwnTag(session, state, tagObject);
    if (!cleanup) {
      session.say('the disposable tag could not be deleted');
      exitCode = EXIT_FAILED;
    }
  }
  try {
    if (kept && tagObject !== undefined && state !== undefined) {
      session.record.tagKept = true;
      session.step('tag-kept', 0, { commit: state.commit, tagObject });
    }
    if (cleanup !== undefined) {
      session.record.tagDeleted = cleanup;
      session.step('tag-cleanup', cleanup ? 0 : EXIT_FAILED);
    }
    return finish(session, exitCode === EXIT_PASSED ? 'passed' : 'failed', exitCode, failedStepOf(session, exitCode));
  } catch {
    session.say('the record could not be written');
    return { exitCode: exitCode === EXIT_PASSED ? EXIT_COULD_NOT_RUN : exitCode, record: session.record };
  }
}
