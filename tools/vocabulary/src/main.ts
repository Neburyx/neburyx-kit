import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { formatViolations, loadConfiguration, scanMessage, scanStaged, scanTree, type Violation } from './scan.ts';

class UsageError extends Error {}

function repositoryRoot(): string {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('not inside a git repository');
  return result.stdout.trim();
}

function run(arguments_: readonly string[]): Violation[] {
  const [mode, file, ...rest] = arguments_;
  const root = repositoryRoot();
  if (mode === undefined) return scanTree(root, loadConfiguration(root));
  if (mode === '--staged' && file === undefined) return scanStaged(root, loadConfiguration(root, 'index'));
  if (mode === '--message' && file !== undefined && rest.length === 0) return scanMessage('commit message', readFileSync(file, 'utf8'), loadConfiguration(root, 'index'));
  throw new UsageError('usage: check:vocabulary [--staged | --message <file>]');
}

try {
  const violations = run(process.argv.slice(2));
  if (violations.length > 0) {
    process.stderr.write(`${formatViolations(violations)}\nRename it, or allow a neutral use with a reason in config/domain-words-allowlist.txt.\n`);
    process.exit(1);
  }
} catch (error) {
  process.stderr.write(`domain vocabulary check: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}
