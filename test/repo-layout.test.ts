import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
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
    for (const folder of ['tools', 'packages', 'examples']) {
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

const isRealDate = (date: string): boolean => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

const sections = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed'];

const changelogProblems = (name: string, text: string | undefined): string[] => {
  if (text === undefined) return [`${name}: a package needs a CHANGELOG.md beside its package.json`];
  const headings = text.split('\n').filter((line) => line.startsWith('#'));
  const problems: string[] = [];
  if (headings[0] !== '# Changelog') problems.push(`${name}: the first heading must be "# Changelog"`);
  if (headings[1] !== '## Unreleased') problems.push(`${name}: the second heading must be "## Unreleased"`);
  const releases = headings.filter((heading) => heading.startsWith('## ')).slice(1).map((heading) => heading.split(' - ')[0]);
  if (new Set(releases).size !== releases.length) problems.push(`${name}: a release heading appears twice`);
  for (const heading of headings.slice(2)) {
    const release = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?) - (\d{4}-\d{2}-\d{2})$/.exec(heading);
    const section = /^### (.+)$/.exec(heading);
    if (release !== null && !isRealDate(release[2] ?? '')) problems.push(`${name}: the date in "${heading}" is not a real date`);
    if (heading.startsWith('## ') && release === null) problems.push(`${name}: a release heading must be "## <version> - <date>", not "${heading}"`);
    else if (heading.startsWith('### ') && !sections.includes(section?.[1] ?? '')) problems.push(`${name}: a section must be one of ${sections.join(', ')}, not "${heading}"`);
    else if (!heading.startsWith('## ') && !heading.startsWith('### ')) problems.push(`${name}: unexpected heading "${heading}"`);
  }
  return problems;
};

const versioningLinkProblem = (readmePath: string, text: string): string | undefined => {
  const target = resolve(root, 'docs/versioning.md');
  const links = [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((match) => match[1] ?? '');
  if (links.some((link) => !/^[a-z]+:/.test(link) && resolve(dirname(`${root}${readmePath}`), link) === target)) return undefined;
  return `${readmePath}: must link to docs/versioning.md with a relative link that resolves to it`;
};

const packageFolders = readdirSync(`${root}packages`, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

describe('the changelog rule', () => {
  it('names the package when the changelog is missing', () => {
    expect(changelogProblems('demo', undefined)).toEqual(['demo: a package needs a CHANGELOG.md beside its package.json']);
  });

  it('names the package and the rule for each malformed heading', () => {
    const text = '# Changes\n## Upcoming\n## 1.0 - soon\n### Tweaked\n';
    const problems = changelogProblems('demo', text);
    expect(problems).toHaveLength(4);
    expect(problems.every((problem) => problem.startsWith('demo: '))).toBe(true);
    expect(problems[0]).toContain('"# Changelog"');
    expect(problems[1]).toContain('"## Unreleased"');
    expect(problems[2]).toContain('"## <version> - <date>"');
    expect(problems[3]).toContain('a section must be one of');
  });

  it('refuses a repeated release heading and a date that does not exist', () => {
    const repeated = changelogProblems('demo', '# Changelog\n## Unreleased\n## 0.1.0 - 2026-01-31\n## 0.1.0 - 2026-01-30\n');
    expect(repeated).toEqual(['demo: a release heading appears twice']);
    const impossible = changelogProblems('demo', '# Changelog\n## Unreleased\n## 0.1.0 - 2026-02-31\n');
    expect(impossible).toEqual(['demo: the date in "## 0.1.0 - 2026-02-31" is not a real date']);
  });

  it('accepts a released entry with listed sections', () => {
    expect(changelogProblems('demo', '# Changelog\n\n## Unreleased\n\n## 0.1.0 - 2026-01-31\n\n### Added\n- x\n')).toEqual([]);
  });
});

describe('the contracts changelog during the rehearsal', () => {
  it('has the Unreleased section and no release entry', () => {
    expect(read('packages/contracts/CHANGELOG.md').split('\n').filter((line) => line.startsWith('#'))).toEqual(['# Changelog', '## Unreleased']);
  });
});

describe('the package changelogs', () => {
  it('lists at least one package', () => {
    expect(packageFolders).toContain('contracts');
  });

  it.each(packageFolders)('%s follows the changelog rule', (folder) => {
    const path = `packages/${folder}/CHANGELOG.md`;
    expect(changelogProblems(folder, existsSync(`${root}${path}`) ? read(path) : undefined)).toEqual([]);
  });
});

describe('the versioning links', () => {
  it('refuses a link that does not resolve, or resolves to another file', () => {
    expect(versioningLinkProblem('README.md', 'no link here')).toContain('docs/versioning.md');
    expect(versioningLinkProblem('README.md', '[v](docs/missing.md)')).toContain('docs/versioning.md');
    expect(versioningLinkProblem('README.md', '[v](docs/release-checklist.md)')).toContain('docs/versioning.md');
    expect(versioningLinkProblem('packages/contracts/README.md', '[v](docs/versioning.md)')).toContain('docs/versioning.md');
  });

  it('accepts a relative link that resolves to the document', () => {
    expect(versioningLinkProblem('README.md', '[v](docs/versioning.md)')).toBeUndefined();
    expect(versioningLinkProblem('packages/contracts/README.md', '[v](../../docs/versioning.md#the-changelog)')).toBeUndefined();
  });

  it.each(['README.md', ...packageFolders.map((folder) => `packages/${folder}/README.md`)])('%s links to the versioning document', (path) => {
    expect(existsSync(`${root}${path}`)).toBe(true);
    expect(versioningLinkProblem(path, read(path))).toBeUndefined();
  });

  it('has the versioning document and the release checklist', () => {
    for (const path of ['docs/versioning.md', 'docs/release-checklist.md']) expect(existsSync(`${root}${path}`)).toBe(true);
  });
});

describe('the workspace layout', () => {
  it('lists packages, tools and examples', () => {
    const workspace = read('pnpm-workspace.yaml');
    expect(workspace).toContain('- packages/*');
    expect(workspace).toContain('- tools/*');
    expect(workspace).toContain('- examples/*');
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
