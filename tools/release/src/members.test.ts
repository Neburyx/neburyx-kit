import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { EXTRA_ROOTS, graphFindings, manifestFindings, memberFindings, type DistFiles } from './members.ts';
import { packPackage } from './pack.ts';
import { listTarballMembers } from './tarball.ts';
import { makeFolder, removeFolders } from './test-support.ts';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

afterAll(removeFolders);

const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = makeFolder('kit-members-scratch-');

const GOOD_MEMBERS = ['package/package.json', 'package/README.md', 'package/CHANGELOG.md', 'package/LICENSE', 'package/NOTICE', 'package/dist/index.js', 'package/dist/index.d.ts', 'package/schemas/a.schema.json'];

describe('the member rules, on planted lists', () => {
  it.each([
    ['a test file', 'package/dist/thing.test.js', /\.test\./],
    ['a holding module', 'package/dist/testing/louvain-holding.js', /louvain-holding/],
    ['a sample sync module', 'package/dist/testing/sample-sync-module.js', /sample-sync-module/],
    ['a probe', 'package/dist/rank-and-group-probe.js', /rank-and-group-probe/],
    ['a test-support file', 'package/dist/test-support/x.js', /test-support/],
    ['a TypeScript source', 'package/dist/index.ts', /TypeScript source/],
    ['an unknown extra member', 'package/extra.txt', /not allowed/],
    ['a map file', 'package/dist/index.js.map', /not allowed/],
  ])('reports %s by package and member', (_label, member, rule) => {
    expect(memberFindings('sample', [...GOOD_MEMBERS, member], true)).toEqual([{ package: 'sample', member, rule: expect.stringMatching(rule) }]);
  });

  it('accepts the allowed members and refuses schemas for a package that has none', () => {
    expect(memberFindings('sample', GOOD_MEMBERS, true)).toEqual([]);
    expect(memberFindings('sample', GOOD_MEMBERS, false)).toHaveLength(1);
  });
});

describe('the manifest rules, on planted manifests', () => {
  const members = ['package/dist/index.js', 'package/dist/index.d.ts'];
  const manifest = { name: '@neburyx-kit/sample', exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } }, dependencies: { '@neburyx-kit/other': '0.1.0' } };
  const siblings = { other: '0.1.0' };

  it('accepts an exact sibling range and members for every export', () => {
    expect(manifestFindings('sample', manifest, members, siblings)).toEqual([]);
  });

  it.each([
    ['a workspace range', { ...manifest, dependencies: { '@neburyx-kit/other': 'workspace:*' } }, /workspace range/],
    ['an inexact sibling range', { ...manifest, dependencies: { '@neburyx-kit/other': '^0.1.0' } }, /not the sibling's exact version/],
    ['a wrong sibling version', { ...manifest, dependencies: { '@neburyx-kit/other': '0.2.0' } }, /not the sibling's exact version/],
    ['the private flag', { ...manifest, private: true }, /private flag/],
    ['an export target that is not a member', { ...manifest, exports: { '.': { types: './dist/index.d.ts', import: './dist/gone.js' } } }, /not a member/],
  ])('reports %s', (_label, planted, rule) => {
    expect(manifestFindings('sample', planted, members, siblings)).toEqual([{ package: 'sample', member: 'package.json', rule: expect.stringMatching(rule) }]);
  });
});

describe('the graph rules, on planted files', () => {
  const manifest = { name: '@neburyx-kit/sample', exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } }, dependencies: { zod: '4.6.7' } };
  const good: DistFiles = { 'index.js': "export { a } from './a.js';\nimport { z } from 'zod';\nimport { readFile } from 'node:fs';\n", 'index.d.ts': "export { a } from './a.js';\n", 'a.js': 'export const a = 1;\n', 'a.d.ts': 'export declare const a: number;\n' };

  it('accepts files reachable from the entry that import only declared packages', () => {
    expect(graphFindings('sample', good, manifest, [])).toEqual([]);
  });

  it.each([
    ['an unreachable module', { ...good, 'orphan.js': 'export const o = 1;\n' }, 'dist/orphan.js', /not reachable/],
    ['a module that imports the private fixtures', { ...good, 'a.js': "import { generate } from '@neburyx-kit/graph-fixtures';\nexport const a = generate;\n" }, 'dist/a.js', /graph-fixtures, which the staged manifest does not declare/],
    ['a module that imports a test runner', { ...good, 'a.js': "import { it } from 'vitest';\nexport const a = it;\n" }, 'dist/a.js', /vitest/],
    ['a .ts URL', { ...good, 'a.js': "export const a = new URL('./x.ts', import.meta.url).href;\n" }, 'dist/a.js', /\.ts file name or URL/],
    ['a declaration of a file that was not shipped', { ...good, 'a.d.ts': "export { b } from './b.js';\n" }, 'dist/a.d.ts', /was not shipped/],
  ])('reports %s', (_label, files, member, rule) => {
    expect(graphFindings('sample', files, manifest, [])).toEqual([{ package: 'sample', member, rule: expect.stringMatching(rule) }]);
  });

  it('reports every listed extra root that is not among the files', () => {
    expect(graphFindings('sample', good, manifest, ['missing-one', 'a', 'missing-two'])).toEqual([
      { package: 'sample', member: 'dist/missing-one.js', rule: expect.stringMatching(/extra root.*not shipped/) },
      { package: 'sample', member: 'dist/missing-two.js', rule: expect.stringMatching(/extra root.*not shipped/) },
    ]);
  });

  it('counts a listed extra root and what only it imports as reachable, and a string literal type in a declaration is not a .ts URL', () => {
    const files: DistFiles = { ...good, 'worker.js': "import { h } from './helper.js';\nexport const w = h;\n", 'helper.js': 'export const h = 1;\n', 'a.d.ts': "export type Path = './x.ts';\n" };
    expect(graphFindings('sample', files, manifest, [])).toHaveLength(2);
    expect(graphFindings('sample', files, manifest, ['worker'])).toEqual([]);
  });
});

function extract(tarball: string): string {
  const folder = makeFolder('kit-members-extract-');
  const result = spawnSync('tar', ['-xzf', tarball, '-C', folder], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  return join(folder, 'package');
}

function readDist(root: string): DistFiles {
  const files: Record<string, string> = {};
  const walk = (folder: string): void => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(join(root, 'dist'), path).split('\\').join('/')] = readFileSync(path, 'utf8');
    }
  };
  walk(join(root, 'dist'));
  return files;
}

const PACKAGES = ['contracts', 'llm-runtime', 'screening', 'evals', 'grounded-answers', 'graph-analysis', 'llm-providers', 'agent-kit'] as const;

function siblingVersions(): Record<string, string> {
  return Object.fromEntries(PACKAGES.map((folder) => [folder, (JSON.parse(readFileSync(join(KIT_ROOT, 'packages', folder, 'package.json'), 'utf8')) as { version: string }).version]));
}

describe('the eight real tarballs', () => {
  it.each(PACKAGES)('%s holds only what it may, reachable, declared and exact', (folder) => {
    const out = makeFolder('kit-members-out-');
    mkdirSync(out, { recursive: true });
    const result = packPackage({ repoRoot: KIT_ROOT, packageDir: `packages/${folder}`, outDir: out, scratchRoot: scratch, ...(folder === 'contracts' ? { schemasDir: 'schemas' } : {}) });
    const members = listTarballMembers(result.tarball);
    const root = extract(result.tarball);
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
    const hasSchemas = members.some((member) => member.startsWith('package/schemas/'));
    expect(hasSchemas).toBe(folder === 'contracts' || folder === 'evals');
    const testing = folder !== 'grounded-answers';
    expect(members.includes('package/dist/testing/index.js') && members.includes('package/dist/testing/index.d.ts')).toBe(testing);
    if (testing) expect(JSON.parse(readFileSync(join(KIT_ROOT, 'packages', folder, 'tsconfig.testing.json'), 'utf8'))).toMatchObject({ files: folder === 'contracts' ? ['src/testing/index.ts', 'src/testing/run.ts'] : ['src/testing/index.ts'] });
    if (folder === 'contracts') expect(members).toContain('package/dist/testing/run.js');
    expect([...memberFindings(folder, members, hasSchemas), ...manifestFindings(folder, manifest, members, siblingVersions()), ...graphFindings(folder, readDist(root), manifest, EXTRA_ROOTS[folder] ?? [])]).toEqual([]);
  });
});
