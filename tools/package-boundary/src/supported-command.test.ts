import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const kitRoot = fileURLToPath(new URL('../../../', import.meta.url));
const vitestBinary = join(kitRoot, 'node_modules/vitest/vitest.mjs');
const template = readFileSync(join(kitRoot, 'tools/package-boundary/template/package-boundary.test.ts.template'), 'utf8');
const created: string[] = [];

afterEach(() => {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function disposableWorkspace(sourceFiles: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'kit-workspace-'));
  created.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'disposable-workspace', private: true, type: 'module' }));
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n  - tools/*\n');
  cpSync(join(kitRoot, 'vitest.config.ts'), join(root, 'vitest.config.ts'));
  cpSync(join(kitRoot, 'tools/package-boundary'), join(root, 'tools/package-boundary'), {
    recursive: true,
    filter: (path) => !path.endsWith('.test.ts') && !path.endsWith('test-support.ts'),
  });
  mkdirSync(join(root, 'node_modules/@neburyx-kit'), { recursive: true });
  symlinkSync(join(root, 'tools/package-boundary'), join(root, 'node_modules/@neburyx-kit/package-boundary'));
  for (const name of ['vitest', 'typescript']) symlinkSync(join(kitRoot, 'node_modules', name), join(root, 'node_modules', name));

  const packageDir = join(root, 'packages/sample');
  mkdirSync(join(packageDir, 'src'), { recursive: true });
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@neburyx-kit/sample' }));
  writeFileSync(join(packageDir, 'tsconfig.build.json'), JSON.stringify({ exclude: ['src/testing/**', 'src/**/*.test.ts', 'src/**/*.spec.ts'] }));
  writeFileSync(join(packageDir, 'src/package-boundary.test.ts'), template);
  for (const [path, content] of Object.entries(sourceFiles)) writeFileSync(join(packageDir, path), content);
  return root;
}

// Hosted CI turns colour on, which splits text such as "Test Files  1 passed (1)" with escape codes.
const ansiEscape = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

function runRootTests(root: string, colour = false): { status: number | null; output: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NO_COLOR;
  delete env.FORCE_COLOR;
  if (colour) env.FORCE_COLOR = '1';
  else env.NO_COLOR = '1';
  const result = spawnSync(process.execPath, [vitestBinary, 'run'], { cwd: root, encoding: 'utf8', env });
  return { status: result.status, output: `${result.stdout}${result.stderr}`.replace(ansiEscape, '') };
}

describe('the root test command with the unmodified template', () => {
  it('discovers the package boundary test and fails with the boundary diagnostic on a violation', () => {
    const result = runRootTests(disposableWorkspace({ 'src/index.ts': "import { x } from '@neburyx/contracts';\nexport { x };" }));
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('packages/sample/src/package-boundary.test.ts');
    expect(result.output).toContain('package boundary violated');
    expect(result.output).toContain('imports the product package @neburyx/contracts');
  });

  it('passes when the package stays inside its boundary', () => {
    const result = runRootTests(disposableWorkspace({ 'src/index.ts': 'export const value = 1;' }));
    expect(result.status).toBe(0);
    expect(result.output).toContain('Test Files  1 passed (1)');
  });

  it('passes with coloured child output, as on hosted CI', () => {
    const result = runRootTests(disposableWorkspace({ 'src/index.ts': 'export const value = 1;' }), true);
    expect(result.status).toBe(0);
    expect(result.output).toContain('Test Files  1 passed (1)');
  });
});
