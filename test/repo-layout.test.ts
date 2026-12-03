import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isExactVersion } from '../tools/licence-check/src/index.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string): string => readFileSync(`${root}${path}`, 'utf8');
const rootPackage: { private?: boolean; scripts?: Record<string, string>; devDependencies?: Record<string, string> } = JSON.parse(read('package.json'));

describe('the root package', () => {
  it('is private and pins every dependency exactly, the toolchain ones included', () => {
    expect(rootPackage.private).toBe(true);
    expect(Object.keys(rootPackage.devDependencies ?? {})).toEqual(expect.arrayContaining(['@types/node', 'eslint', 'typescript', 'typescript-eslint', 'vitest']));
    for (const [name, version] of Object.entries(rootPackage.devDependencies ?? {})) if (!name.startsWith('@neburyx-kit/')) expect(isExactVersion(version), name).toBe(true);
  });

  it('lets every manifest pin a third-party dependency only as an exact version, which the licence check ties to the lockfile', () => {
    for (const folder of ['tools', 'packages']) {
      for (const entry of readdirSync(`${root}${folder}`, { withFileTypes: true })) {
        const manifest = `${root}${folder}/${entry.name}/package.json`;
        if (!entry.isDirectory() || !existsSync(manifest)) continue;
        const declared: Record<string, Record<string, string> | undefined> = JSON.parse(readFileSync(manifest, 'utf8'));
        for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
          for (const [name, version] of Object.entries(declared[field] ?? {})) {
            if (!name.startsWith('@neburyx-kit/')) expect(isExactVersion(version), `${folder}/${entry.name} ${name}`).toBe(true);
          }
        }
      }
    }
  });

  it('lints with no warnings allowed', () => {
    expect(rootPackage.scripts?.lint).toContain('--max-warnings 0');
  });
});

describe('the contracts package changelog', () => {
  it('has an Unreleased section and no released entry', () => {
    const lines = read('packages/contracts/CHANGELOG.md').split('\n').filter((line) => line.startsWith('#'));
    expect(lines).toEqual(['# Changelog', '## Unreleased']);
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

  it('runs the licence check inside the one check command, after the install', () => {
    expect((rootPackage.scripts?.check ?? '').split('&&').map((step) => step.trim())).toContain('pnpm check:licences');
    expect(rootPackage.scripts?.['check:licences']).toBe('node tools/licence-check/src/main.ts');
    const steps = workflow.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('- run:'));
    expect(steps).toContain('- run: pnpm install --frozen-lockfile');
    expect(steps.at(-1)).toBe('- run: pnpm check');
    for (const line of workflow.split('\n').map((entry) => entry.trim())) expect(line, 'a step must not be disabled or allowed to fail').not.toMatch(/^(if:|continue-on-error:|working-directory:)/);
    expect(steps.indexOf('- run: pnpm install --frozen-lockfile')).toBeLessThan(steps.indexOf('- run: pnpm check'));
  });

  it('does not run the local-only hook test', () => {
    expect(workflow).not.toContain('check:hooks');
    expect(rootPackage.scripts?.check).not.toContain('check:hooks');
  });
});

describe('the documents that name the licence check', () => {
  for (const file of ['CLAUDE.md', 'README.md']) {
    it(`${file} names the check, the update command and the release rule`, () => {
      const text = read(file);
      expect(text).toContain('pnpm check:licences');
      expect(text).toContain('pnpm licences:update');
      expect(text).toContain('pnpm check:licences --archive');
      expect(text).toMatch(/before a release artifact is packed/i);
      expect(text).toMatch(/pnpm install --frozen-lockfile\W+and\W+pnpm check:licences\W+\(exit 0\),? then/);
      expect(text).toMatch(/after packing and before tagging or vendoring/i);
      expect(text).toMatch(/exit 0[^)]*must equal the one the private archive scan and the release notes record/);
      expect(text).toMatch(/member list/);
      expect(text).toMatch(/private archive scan/);
      expect(text).toMatch(/release notes/);
      expect(text).toMatch(/permissive licences only/i);
      expect(text).toContain('config/licence-exceptions.txt');
    });
  }

  for (const file of ['CLAUDE.md', 'README.md']) {
    it(`${file} says a package pin is added only with the check`, () => {
      expect(read(file)).toMatch(/pin is added only with the (licence )?check/);
    });
  }
});
