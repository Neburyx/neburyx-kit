import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string): string => readFileSync(`${root}${path}`, 'utf8');
const rootPackage: { private?: boolean; scripts?: Record<string, string>; devDependencies?: Record<string, string> } = JSON.parse(read('package.json'));

describe('the root package', () => {
  it('is private and pins every toolchain dependency exactly', () => {
    expect(rootPackage.private).toBe(true);
    expect(Object.keys(rootPackage.devDependencies ?? {}).sort()).toEqual(['@types/node', 'eslint', 'typescript', 'typescript-eslint', 'vitest']);
    for (const version of Object.values(rootPackage.devDependencies ?? {})) expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('is the only manifest that declares an external dependency', () => {
    for (const folder of ['tools', 'packages']) {
      for (const entry of readdirSync(`${root}${folder}`, { withFileTypes: true })) {
        const manifest = `${root}${folder}/${entry.name}/package.json`;
        if (!entry.isDirectory() || !existsSync(manifest)) continue;
        const declared: Record<string, Record<string, string> | undefined> = JSON.parse(readFileSync(manifest, 'utf8'));
        for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
          const external = Object.keys(declared[field] ?? {}).filter((name) => !name.startsWith('@neburyx-kit/'));
          expect(external, `${folder}/${entry.name} ${field}`).toEqual([]);
        }
      }
    }
  });

  it('lints with no warnings allowed', () => {
    expect(rootPackage.scripts?.lint).toContain('--max-warnings 0');
  });
});

describe('the workspace layout', () => {
  it('lists packages and tools', () => {
    const workspace = read('pnpm-workspace.yaml');
    expect(workspace).toContain('- packages/*');
    expect(workspace).toContain('- tools/*');
  });

  it('has schemas and examples folders with a readme, and no python folder', () => {
    for (const folder of ['schemas', 'examples']) expect(existsSync(`${root}${folder}/README.md`)).toBe(true);
    expect(existsSync(`${root}python`)).toBe(false);
  });

  it('turns strict mode on', () => {
    expect(read('tsconfig.base.json')).toContain('"strict": true');
  });
});

describe('the CI workflow', () => {
  const workflow = read('.github/workflows/ci.yml');

  it('runs on every push and on pull requests', () => {
    expect(workflow).toMatch(/push:\s*\n\s*branches: \['\*\*'\]/);
    expect(workflow).toContain('pull_request:');
  });

  it('installs from the lockfile and runs the one check command', () => {
    expect(workflow).toContain('pnpm install --frozen-lockfile');
    expect(workflow).toContain('run: pnpm check');
  });

  it('pins the runner image and the action versions', () => {
    expect(workflow).toMatch(/runs-on: ubuntu-\d+\.\d+/);
    for (const line of workflow.split('\n').filter((entry) => entry.includes('uses:'))) expect(line).toMatch(/@v\d+\.\d+\.\d+/);
  });

  it('does not run the local-only hook test', () => {
    expect(workflow).not.toContain('check:hooks');
    expect(rootPackage.scripts?.check).not.toContain('check:hooks');
  });
});
