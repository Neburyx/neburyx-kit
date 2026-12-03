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

export function scratchFolders(): string[] {
  return readdirSync(tmpdir()).filter((name) => name.startsWith('kit-pack-'));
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
  writeFiles(root, files);
  git(root, ['add', '-A']);
  return root;
}
