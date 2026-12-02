import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');

export interface Outcome {
  readonly status: number;
  readonly output: string;
}

const owned: string[] = [];

export function makeTemporaryFolder(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  owned.push(folder);
  return folder;
}

export function removeTemporaryFolders(): void {
  for (const folder of owned.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function git(cwd: string, args: readonly string[], input?: string): Outcome {
  const result = spawnSync('git', [...args], { cwd, encoding: 'utf8', input });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

export function mustGit(cwd: string, args: readonly string[]): string {
  const outcome = git(cwd, args);
  if (outcome.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${outcome.output.trim()}`);
  return outcome.output;
}

export function createDisposableRepo(): string {
  const root = makeTemporaryFolder('kit-hooks-');
  mustGit(root, ['init', '-q', '-b', 'main']);
  mustGit(root, ['config', '--local', 'user.name', 'Hook Check']);
  mustGit(root, ['config', '--local', 'user.email', 'hook-check@example.invalid']);
  for (const path of ['.githooks', 'scripts/install-hooks.sh', 'tools/vocabulary', 'config']) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(join(KIT_ROOT, path), join(root, path), { recursive: true });
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { 'check:vocabulary': 'node tools/vocabulary/src/main.ts' } }));
  return root;
}

export function install(root: string, privateHooks: string, environment?: NodeJS.ProcessEnv): Outcome {
  const result = spawnSync('sh', [join(root, 'scripts/install-hooks.sh'), privateHooks], { cwd: root, encoding: 'utf8', env: environment ? { ...process.env, ...environment } : process.env });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

export function commitCount(root: string): number {
  const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  if (head.status === 1) return 0;
  if (head.status !== 0) throw new Error(`git rev-parse HEAD failed: ${head.output.trim()}`);
  return Number(mustGit(root, ['rev-list', '--count', 'HEAD']).trim());
}

export function stageFile(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
  mustGit(root, ['add', path]);
}

export function seedCommit(root: string): void {
  mustGit(root, ['add', '-A']);
  mustGit(root, ['commit', '-q', '--no-verify', '-m', 'seed']);
}
