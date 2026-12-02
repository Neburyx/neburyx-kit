import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export interface TemporaryRepo {
  readonly root: string;
  readonly packageDir: string;
}

export interface PackageSpec {
  readonly name?: string;
  readonly dependencies?: Record<string, string>;
  readonly buildExclude?: readonly string[];
  readonly files: Readonly<Record<string, string>>;
}

const DEFAULT_EXCLUDE = ['src/testing/**', 'src/**/*.test.ts', 'src/**/*.spec.ts'];

const created: string[] = [];

export function removeTemporaryRepos(): void {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function createTemporaryRepo(spec: PackageSpec, folderName = 'sample'): TemporaryRepo {
  const root = mkdtempSync(join(tmpdir(), 'kit-boundary-'));
  created.push(root);
  const packageDir = join(root, 'packages', folderName);
  const write = (relativePath: string, content: string): void => {
    const path = join(packageDir, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  write('package.json', JSON.stringify({ name: spec.name ?? `@neburyx-kit/${folderName}`, dependencies: spec.dependencies ?? {} }));
  write('tsconfig.build.json', JSON.stringify({ exclude: spec.buildExclude ?? DEFAULT_EXCLUDE }));
  for (const [path, content] of Object.entries(spec.files)) write(path, content);
  return { root, packageDir };
}
