import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isAllowed, parseAllowlist, type AllowRule } from './allowlist.ts';
import { findWords, parseWordList } from './words.ts';

export const WORD_LIST_PATH = 'config/domain-words.txt';
export const ALLOWLIST_PATH = 'config/domain-words-allowlist.txt';
const EXEMPT_PATHS = new Set([WORD_LIST_PATH, ALLOWLIST_PATH, 'pnpm-lock.yaml']);
const IGNORED_FOLDERS = ['node_modules/', 'dist/'];

export interface Violation {
  readonly file: string;
  readonly line: number;
  readonly entry: string;
}

export interface Configuration {
  readonly entries: readonly string[];
  readonly allowed: readonly AllowRule[];
}

export type ConfigurationSource = 'worktree' | 'index';

function git(repoRoot: string, args: string[]): Buffer {
  const result = spawnSync('git', args, { cwd: repoRoot, maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString('utf8')}`);
  return result.stdout;
}

function readConfigurationFile(repoRoot: string, path: string, source: ConfigurationSource): string | undefined {
  if (source === 'index') {
    if (git(repoRoot, ['ls-files', '--stage', '-z', '--', path]).length === 0) return undefined;
    return git(repoRoot, ['show', `:${path}`]).toString('utf8');
  }
  const absolute = join(repoRoot, path);
  if (!existsSync(absolute)) return undefined;
  if (relative(realpathSync(repoRoot), realpathSync(absolute)).startsWith('..')) throw new Error(`${path} resolves outside the checkout through a symbolic link`);
  return readFileSync(absolute, 'utf8');
}

export function loadConfiguration(repoRoot: string, source: ConfigurationSource = 'worktree'): Configuration {
  const list = readConfigurationFile(repoRoot, WORD_LIST_PATH, source);
  if (list === undefined) throw new Error(`the word list ${WORD_LIST_PATH} is missing${source === 'index' ? ' from the staged content' : ''}`);
  const entries = parseWordList(list);
  if (entries.length === 0) throw new Error(`the word list ${WORD_LIST_PATH} holds no entry`);
  const allowlist = readConfigurationFile(repoRoot, ALLOWLIST_PATH, source);
  return { entries, allowed: allowlist === undefined ? [] : parseAllowlist(allowlist) };
}

function isScanned(path: string): boolean {
  return !EXEMPT_PATHS.has(path) && !IGNORED_FOLDERS.some((folder) => path.startsWith(folder) || path.includes(`/${folder}`));
}

export function scanText(path: string, text: string, configuration: Configuration): Violation[] {
  if (!isScanned(path)) return [];
  return findWords(text, configuration.entries)
    .filter((finding) => !isAllowed(configuration.allowed, path, finding.entry))
    .map((finding) => ({ file: path, line: finding.line, entry: finding.entry }));
}

function scanBuffer(path: string, buffer: Buffer, configuration: Configuration): Violation[] {
  return buffer.includes(0) ? [] : scanText(path, buffer.toString('utf8'), configuration);
}

function paths(output: Buffer): string[] {
  return output.toString('utf8').split('\0').filter((path) => path !== '');
}

export function scanTree(repoRoot: string, configuration: Configuration): Violation[] {
  const files = paths(git(repoRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']));
  const realRoot = realpathSync(repoRoot);
  const violations: Violation[] = [];
  for (const path of files) {
    const absolute = join(repoRoot, path);
    if (!existsSync(absolute) || !isScanned(path) || lstatSync(absolute).isSymbolicLink()) continue;
    if (relative(realRoot, realpathSync(absolute)).startsWith('..')) continue;
    violations.push(...scanBuffer(path, readFileSync(absolute), configuration));
  }
  return violations;
}

export function scanStaged(repoRoot: string, configuration: Configuration): Violation[] {
  const staged = paths(git(repoRoot, ['diff', '--cached', '--name-only', '-z', '--no-renames', '--diff-filter=ACMRT']));
  return staged.filter(isScanned).flatMap((path) => scanBuffer(path, git(repoRoot, ['show', `:${path}`]), configuration));
}

export function scanMessage(path: string, messageText: string, configuration: Configuration): Violation[] {
  return findWords(messageText, configuration.entries).map((finding) => ({ file: path, line: finding.line, entry: finding.entry }));
}

export function formatViolations(violations: readonly Violation[]): string {
  return violations.map((violation) => `${violation.file}:${violation.line} '${violation.entry}' is a domain-pack word [domain-vocabulary]`).join('\n');
}
