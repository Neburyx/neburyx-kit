import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const owned: string[] = [];

export function makeFolder(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  owned.push(folder);
  return folder;
}

export function removeFolders(): void {
  for (const folder of owned.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function readFolders(folder: string): string[] {
  return readdirSync(folder);
}

export function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync('git', [...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

export function writeFiles(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

export const SYNTHETIC_TSCONFIG = JSON.stringify({
  compilerOptions: { target: 'ES2023', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, skipLibCheck: true, declaration: true, allowImportingTsExtensions: true, noEmit: true, types: [] },
  include: ['src'],
  exclude: ['src/**/*.test.ts'],
});

export function syntheticFiles(overrides: Readonly<Record<string, string | null>> = {}): Record<string, string> {
  const files: Record<string, string> = {
    'packages/sample/package.json': JSON.stringify({ name: '@neburyx-kit/sample', version: '1.2.3', private: true, license: 'Apache-2.0', type: 'module', main: 'src/index.ts', devDependencies: { '@neburyx-kit/other': 'workspace:*' } }),
    'packages/sample/tsconfig.build.json': SYNTHETIC_TSCONFIG,
    'packages/sample/src/index.ts': "export { answer } from './answer.ts';\n",
    'packages/sample/src/answer.ts': 'export const answer: number = 42;\n',
    'packages/sample/src/answer.test.ts': "import { answer } from './answer.ts';\nexport const copy = answer;\n",
    'packages/sample/README.md': '# sample\n',
    'packages/sample/CHANGELOG.md': '# Changelog\n\n## Unreleased\n',
    'LICENSE': 'licence text\n',
    'NOTICE': 'notice text\n',
    'schemas/thing.schema.json': '{"$id":"https://example.invalid/schemas/thing"}\n',
    'schemas/README.md': '# schemas\n',
    'schemas/fixtures/thing/valid/one.json': '{}\n',
    'schemas/fixtures/thing/invalid/two.json': '[]\n',
  };
  for (const [path, content] of Object.entries(overrides)) {
    if (content === null) delete files[path];
    else files[path] = content;
  }
  return files;
}

export function createRepo(files: Readonly<Record<string, string>>): string {
  const root = makeFolder('kit-release-repo-');
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'Test']);
  git(root, ['config', 'user.email', 'test@example.invalid']);
  writeFiles(root, files);
  git(root, ['add', '-A']);
  return root;
}

export function commitAll(root: string): string {
  git(root, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'initial']);
  return git(root, ['rev-parse', 'HEAD']).trim();
}

function which(command: string): string {
  return spawnSync('sh', ['-c', `command -v ${command}`], { encoding: 'utf8' }).stdout.trim();
}

const PNPM_SHIM = (realPnpm: string): string => `#!/bin/sh
echo "pnpm $*" >> "$STUB_LOG"
case "$1" in
  pack) exec ${realPnpm} "$@" ;;
  install) exit \${STUB_EXIT_INSTALL:-0} ;;
  publish) exit 0 ;;
  check:licences)
    if [ "$2" = "--archive" ]; then
      if [ "\${STUB_SWAP_AT:-}" = "licence-archive" ]; then echo x >> "$STUB_SWAP_FILE"; fi
      echo "sha256 \${STUB_LICENCE_DIGEST:-$(shasum -a 256 "$3" | cut -d' ' -f1)} archive"
      exit \${STUB_EXIT_LICENCE_ARCHIVE:-0}
    fi
    exit \${STUB_EXIT_LICENCES:-0} ;;
esac
exec ${realPnpm} "$@"
`;

const GIT_SHIM = (realGit: string): string => `#!/bin/sh
echo "git $*" >> "$STUB_LOG"
if [ "$1" = "update-ref" ] && [ "$2" = "-d" ] && [ -n "\${STUB_FAIL_TAG_DELETE:-}" ] && [ "\${3#refs/tags/}" != "$3" ]; then exit 1; fi
if [ "$1" = "update-ref" ] && [ "$2" = "-d" ] && [ -n "\${STUB_FAIL_MIRROR_PRUNE:-}" ]; then case "$PWD" in *mirror.git) exit 1 ;; esac; fi
if [ "$1" = "clone" ] && [ -n "\${STUB_MOVE_MIRROR_REF:-}" ]; then
  ${realGit} "$@" || exit $?
  for mirror; do :; done
  tree=$(${realGit} -C "$mirror" rev-parse 'refs/heads/main^{tree}')
  moved=$(GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid ${realGit} -C "$mirror" commit-tree -m moved "$tree")
  ${realGit} -C "$mirror" update-ref refs/heads/main "$moved"
  exit 0
fi
if [ "$1" = "tag" ] && [ "$2" = "-a" ] && [ -n "\${STUB_LOCK_FILE:-}" ]; then
  ${realGit} "$@" || exit $?
  chmod 444 "$STUB_LOCK_FILE"
  exit 0
fi
exec ${realGit} "$@"
`;

const HOOK_SHIMS: Readonly<Record<string, string>> = {
  'scan-history.sh': `echo "history $*" >> "$STUB_LOG"
if [ "\${STUB_SWAP_AT:-}" = "history" ]; then echo x >> "$STUB_SWAP_FILE"; fi
exit \${STUB_EXIT_HISTORY:-0}
`,
  'scan-archive.sh': `echo "archive $*" >> "$STUB_LOG"
if [ "\${STUB_SWAP_AT:-}" = "archive" ]; then echo x >> "$STUB_SWAP_FILE"; fi
if [ -n "\${STUB_ARCHIVE_BARE:-}" ]; then echo "archive check: no findings, \${STUB_ARCHIVE_DIGEST:-$2}"; else echo "archive check: no findings, SHA-256 \${STUB_ARCHIVE_DIGEST:-$2}"; fi
if [ -n "\${STUB_ARCHIVE_LINE:-}" ]; then echo "$STUB_ARCHIVE_LINE"; fi
exit \${STUB_EXIT_ARCHIVE:-0}
`,
  'scan-tag.sh': `echo "tag-scan $*" >> "$STUB_LOG"
if [ -n "\${STUB_REPLACE_TAG:-}" ]; then GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid git -C "$2" tag -f -a -m other "$3" >/dev/null; fi
if [ "\${STUB_EXIT_TAG:-0}" != "0" ]; then echo "tag finding: message line 1"; fi
exit \${STUB_EXIT_TAG:-0}
`,
};

export interface Shims {
  readonly dir: string;
  readonly hooks: string;
  readonly log: string;
  readonly env: NodeJS.ProcessEnv;
}

export function createShims(): Shims {
  const root = makeFolder('kit-release-shims-');
  const dir = join(root, 'bin');
  const hooks = join(root, 'hooks');
  mkdirSync(dir);
  mkdirSync(hooks);
  writeFileSync(join(dir, 'pnpm'), PNPM_SHIM(which('pnpm')), { mode: 0o755 });
  writeFileSync(join(dir, 'git'), GIT_SHIM(which('git')), { mode: 0o755 });
  for (const [name, body] of Object.entries(HOOK_SHIMS)) writeFileSync(join(hooks, name), `#!/bin/sh\n${body}`, { mode: 0o755 });
  const log = join(root, 'calls.log');
  writeFileSync(log, '');
  return { dir, hooks, log, env: { PATH: `${dir}:${process.env.PATH ?? ''}`, STUB_LOG: log } };
}
