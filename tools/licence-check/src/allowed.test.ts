import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.ts';
import { parseExceptions } from './exceptions.ts';
import { evaluateLicence } from './spdx.ts';
import { createFakeRepo, removeFakeRepos, type FakePackage } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const importers = (...names: string[]) => ({ '.': { devDependencies: Object.fromEntries(names.map((name) => [name, '1.0.0'])) } });
const pkg = (name: string, licence: unknown, extra: Partial<FakePackage> = {}): FakePackage => ({ name, version: '1.0.0', licence, ...extra });
const single = (licence: unknown, extra: Partial<FakePackage> = {}) => ({ packages: [pkg('subject', licence, extra)], importers: importers('subject') });
const exception = (identity: string, licence = 'MPL-2.0', approval = 'approved 2026-12-02', reason = 'a reason'): string => `${identity} | ${licence} | ${approval} | ${reason}\n`;

describe('copyleft licences', () => {
  it.each(['GPL-2.0-only', 'GPL-3.0-or-later', 'AGPL-3.0-only', 'LGPL-2.1-only', 'LGPL-3.0-or-later', 'SSPL-1.0'])('exits 1 naming the package, the licence and the word copyleft for %s', (licence) => {
    const result = runCli(createFakeRepo(single(licence)));
    expect(result.code).toBe(1);
    expect(result.err).toContain(`subject@1.0.0: licence ${licence} is copyleft`);
  });

  it('refuses a copyleft licence even when an exception line names it', () => {
    const result = runCli(createFakeRepo({ ...single('GPL-3.0-only'), exceptions: exception('subject@1.0.0', 'GPL-3.0-only') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('config/licence-exceptions.txt line 1: names GPL-3.0-only, and only MPL-2.0 and Unlicense can be excepted');
  });

  it('refuses a package named igraph whatever licence it declares', () => {
    const result = runCli(createFakeRepo({ packages: [pkg('igraph', 'MIT')], importers: importers('igraph') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('igraph@1.0.0: is a refused package');
  });

  it('refuses igraph even when the refused-names list is empty', () => {
    const result = runCli(createFakeRepo({ packages: [pkg('igraph', 'MIT')], importers: importers('igraph'), refused: '' }));
    expect(result.err).toContain('igraph@1.0.0: is a refused package');
  });

  it('refuses a name added to the list', () => {
    const result = runCli(createFakeRepo({ ...single('MIT'), refused: 'subject\n' }));
    expect(result.err).toContain('subject@1.0.0: is a refused package');
  });

  it('exits 2 when the refused-names list is missing', () => {
    expect(runCli(createFakeRepo({ ...single('MIT'), refused: null })).code).toBe(2);
  });
});

describe('licence expressions', () => {
  it.each([
    ['MIT', 'allowed'],
    ['Apache-2.0', 'allowed'],
    ['(MIT OR Apache-2.0)', 'allowed'],
    ['MIT OR GPL-3.0-only', 'allowed'],
    ['GPL-2.0-only OR MIT', 'allowed'],
    ['MIT AND GPL-3.0-only', 'copyleft'],
    ['(MIT OR ISC) AND BSD-3-Clause', 'allowed'],
    ['MIT AND (GPL-2.0-only OR ISC)', 'allowed'],
    ['MPL-2.0 OR MIT', 'allowed'],
    ['MPL-2.0 AND MIT', 'weak'],
    ['Unlicense', 'listed'],
    ['Unlicense OR MIT', 'allowed'],
    ['Unlicense AND MIT', 'listed'],
    ['MPL-2.0', 'weak'],
    ['MIT WITH Classpath-exception-2.0', 'invalid'],
    ['GPL-2.0-only WITH Classpath-exception-2.0', 'invalid'],
    ['Made-Up-1.0', 'invalid'],
    ['mit', 'allowed'],
    ['apache-2.0', 'allowed'],
    ['gpl-3.0-only', 'copyleft'],
    ['Mpl-2.0', 'weak'],
    ['(MIT', 'invalid'],
    ['MIT)', 'invalid'],
    ['MIT OR', 'invalid'],
    ['OR MIT', 'invalid'],
    ['MIT AND AND ISC', 'invalid'],
    ['MIT; GPL-3.0-only', 'invalid'],
    ['MIT OR Made-Up-1.0', 'invalid'],
    ['MIT OR GPL-example', 'invalid'],
    ['MIT OR AGPL-2.1-only', 'invalid'],
    ['LGPL-3.1-or-later', 'invalid'],
    ['GPL-9.0-only', 'invalid'],
    ['GPL-2.0+', 'copyleft'],
    ['LGPL-2.1', 'copyleft'],
    ['AGPL-3.0-or-later', 'copyleft'],
    ['Made-Up-1.0 OR MIT', 'invalid'],
    ['ISC OR (MIT WITH Classpath-exception-2.0)', 'invalid'],
    ['GPL-3.0-only OR Made-Up-1.0', 'invalid'],
    ['UNLICENSED', 'invalid'],
    ['SEE LICENSE IN LICENSE.md', 'invalid'],
  ])('reads %s as %s', (expression, verdict) => {
    expect(evaluateLicence(expression).verdict).toBe(verdict);
  });

  it.each(['MIT WITH Classpath-exception-2.0', 'Made-Up-1.0', '(MIT', 'UNLICENSED', 'SEE LICENSE IN LICENSE.md'])('exits 1 naming the package for the expression %s', (licence) => {
    const result = runCli(createFakeRepo(single(licence)));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: licence');
    expect(result.err).toContain('cannot be allowed');
  });

  it('exits 1 naming a package that declares no licence', () => {
    const result = runCli(createFakeRepo(single(undefined, { noLicence: true })));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: declares no licence');
  });

  it('reads a legacy licenses array as alternatives and keeps one NOTICE text for it', () => {
    const allowed = runCli(createFakeRepo(single(undefined, { noLicence: true, manifest: { licenses: [{ type: 'MIT' }, { type: 'GPL-3.0-only' }] }, noticeLicence: '(MIT OR GPL-3.0-only)' })));
    expect(allowed.code).toBe(0);
    const refused = runCli(createFakeRepo(single(undefined, { noLicence: true, manifest: { licenses: [{ type: 'GPL-3.0-only' }] }, noticeLicence: 'GPL-3.0-only' })));
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('copyleft');
  });

  it.each(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BlueOak-1.0.0', '0BSD'])('reports no violation for %s', (licence) => {
    expect(runCli(createFakeRepo(single(licence))).code).toBe(0);
  });
});

describe('weak copyleft exceptions', () => {
  const mpl = single('MPL-2.0');

  it('exits 1 naming a weak copyleft package with no exception', () => {
    const result = runCli(createFakeRepo(mpl));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: licence MPL-2.0 is weak copyleft and has no entry');
  });

  it('accepts a dev-only package with an exact exception', () => {
    expect(runCli(createFakeRepo({ ...mpl, exceptions: exception('subject@1.0.0') })).code).toBe(0);
  });

  it('exits 1 for an exception on a package reachable from a root production group, naming the path', () => {
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { '.': { dependencies: { subject: '1.0.0' } } }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: is excepted but reachable from production dependencies: . > subject@1.0.0');
  });

  it('exits 1 for an exception on a package reachable from the production group of a private workspace package other than the root', () => {
    const host = pkg('host', 'MIT', { dependencies: { subject: '1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [host, pkg('subject', 'MPL-2.0')], importers: { '.': { devDependencies: { host: '1.0.0' } }, 'tools/member': { dependencies: { host: '1.0.0' } } }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('is excepted but reachable from production dependencies: tools/member > host@1.0.0 > subject@1.0.0');
  });

  it('exits 1 for an exception on a package reached through a resolved peer from a production group', () => {
    const host = pkg('host', 'MIT', { dependencies: { subject: '1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [host, pkg('subject', 'MPL-2.0')], importers: { '.': { dependencies: { host: '1.0.0' } } }, exceptions: exception('subject@1.0.0') }));
    expect(result.err).toContain('is excepted but reachable from production dependencies');
  });

  it('does not let an exception for MPL-2.0 cover a different declaration that holds it', () => {
    const result = runCli(createFakeRepo({ ...single('MPL-2.0 AND MIT'), exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: licence MPL-2.0 AND MIT is weak copyleft and has no entry');
  });

  it('exits 1 for an exception on a package that no development path reaches', () => {
    const result = runCli(createFakeRepo({ packages: [pkg('other', 'MIT'), pkg('subject', 'MPL-2.0')], importers: importers('other'), exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: is excepted but no development path to it was found');
  });

  it('exits 1 for an exception on a package that a publishable workspace package also declares as a peer, naming the path', () => {
    const lib = JSON.stringify({ name: 'lib', devDependencies: { subject: '1.0.0' }, peerDependencies: { subject: '^1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { 'packages/lib': { devDependencies: { subject: '1.0.0' } } }, files: { 'packages/lib/package.json': lib }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: is excepted but reachable from production dependencies: packages/lib (peer) > subject@1.0.0');
  });

  it('follows a peer that the workspace root provides when the member has no entry for it', () => {
    const lib = JSON.stringify({ name: 'lib', peerDependencies: { subject: '^1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/lib': {} }, files: { 'packages/lib/package.json': lib }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('is excepted but reachable from production dependencies: packages/lib (peer) > subject@1.0.0');
  });

  it.each([
    ['plain', 'resolvePeersFromWorkspaceRoot: false\n'],
    ['with an inline comment', 'resolvePeersFromWorkspaceRoot: false # kept off\n'],
    ['quoted', "resolvePeersFromWorkspaceRoot: 'false'\n"],
  ])('does not follow a root peer binding when pnpm-workspace.yaml turns the fallback off (%s)', (_name, setting) => {
    const lib = JSON.stringify({ name: 'lib', peerDependencies: { subject: '^1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/lib': {} }, files: { 'packages/lib/package.json': lib, 'pnpm-workspace.yaml': `packages:\n  - packages/*\n${setting}` }, exceptions: exception('subject@1.0.0') }));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it('ignores a .npmrc setting for the fallback, as the pinned pnpm does', () => {
    const lib = JSON.stringify({ name: 'lib', peerDependencies: { subject: '^1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/lib': {} }, files: { 'packages/lib/package.json': lib, '.npmrc': 'resolve-peers-from-workspace-root=false\n' }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('is excepted but reachable from production dependencies');
  });

  it('keeps an exception exact: a declaration spelled mpl-2.0 is not covered by the line for MPL-2.0', () => {
    const result = runCli(createFakeRepo({ ...single('mpl-2.0'), exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('licence mpl-2.0 is weak copyleft');
  });

  it('uses the member binding for a peer, even a workspace link, before the root fallback', () => {
    const lib = JSON.stringify({ name: 'lib', devDependencies: { subject: 'workspace:*' }, peerDependencies: { subject: '^1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { '.': { devDependencies: { subject: '1.0.0' } }, 'packages/lib': { devDependencies: { subject: 'link:../local' } } }, files: { 'packages/lib/package.json': lib, 'packages/local/package.json': JSON.stringify({ name: 'subject', version: '1.0.0' }) }, exceptions: exception('subject@1.0.0') }));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });

  it('does not count a peer declared by a private workspace package', () => {
    const lib = JSON.stringify({ name: 'lib', private: true, devDependencies: { subject: '1.0.0' }, peerDependencies: { subject: '^1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0')], importers: { 'packages/lib': { devDependencies: { subject: '1.0.0' } } }, files: { 'packages/lib/package.json': lib }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(0);
  });

  it('invalidates an exception when the version changes', () => {
    const result = runCli(createFakeRepo({ packages: [pkg('subject', 'MPL-2.0', { version: '1.0.1' })], importers: { '.': { devDependencies: { subject: '1.0.1' } } }, exceptions: exception('subject@1.0.0') }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('config/licence-exceptions.txt line 1: names subject@1.0.0, which is not in the resolved tree');
    expect(result.err).toContain('subject@1.0.1: licence MPL-2.0 is weak copyleft and has no entry');
  });

  it('exits 1 for an exception whose licence differs from the package licence', () => {
    const result = runCli(createFakeRepo({ ...single('MIT'), exceptions: exception('subject@1.0.0') }));
    expect(result.err).toContain('line 1: names subject@1.0.0, whose licence is not MPL-2.0');
  });

  it.each([
    ['a missing reason', 'subject@1.0.0 | MPL-2.0 | approved 2026-12-02 |\n'],
    ['a missing date', 'subject@1.0.0 | MPL-2.0 | | a reason\n'],
    ['an impossible date', 'subject@1.0.0 | MPL-2.0 | approved 2026-02-30 | a reason\n'],
    ['a date without the word approved', 'subject@1.0.0 | MPL-2.0 | 2026-12-02 | a reason\n'],
    ['a missing field', 'subject@1.0.0 | MPL-2.0 | approved 2026-12-02\n'],
    ['a name without a version', 'subject | MPL-2.0 | approved 2026-12-02 | a reason\n'],
  ])('exits 1 naming the line for %s', (_name, line) => {
    const result = runCli(createFakeRepo({ ...mpl, exceptions: line }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('config/licence-exceptions.txt line 1');
  });

  it('exits 1 for a repeated exception', () => {
    const parsed = parseExceptions(`${exception('subject@1.0.0')}${exception('subject@1.0.0')}`);
    expect(parsed.violations).toHaveLength(1);
    expect(parsed.violations[0]?.message).toContain('repeats');
  });

  it('judges a skipped package by its NOTICE entry', () => {
    const native = pkg('native', 'MPL-2.0', { optional: true, installed: false });
    const repo = { packages: [pkg('host', 'MIT'), native], importers: importers('host', 'native'), skipped: ['native@1.0.0'] };
    expect(runCli(createFakeRepo(repo)).err).toContain('native@1.0.0: licence MPL-2.0 is weak copyleft');
    expect(runCli(createFakeRepo({ ...repo, exceptions: exception('native@1.0.0') })).code).toBe(0);
  });
});

describe('the repo tree', () => {
  it('passes, every package allowed or excepted by an exact entry', () => {
    const result = runCli(resolve(import.meta.dirname, '..', '..', '..'));
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });
});

describe('the Unlicense, allowed for one exact version reached by one exact path', () => {
  const unlicensed = (extra: Partial<FakePackage> = {}) => pkg('subject', 'Unlicense', extra);
  const line = (via = 'host@1.0.0', identity = 'subject@1.0.0'): string => `${identity} | Unlicense | approved 2026-12-03 | a reason | via ${via}\n`;
  const host = pkg('host', 'MIT', { dependencies: { subject: '1.0.0' } });
  const production = { '.': { dependencies: { host: '1.0.0' } } };

  it('exits 1 naming a package under the Unlicense with no listed version', () => {
    const result = runCli(createFakeRepo({ packages: [host, unlicensed()], importers: production }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: licence Unlicense is allowed only for an exact package version listed in config/licence-exceptions.txt');
  });

  it('accepts the exact listed version at its listed path, even when it ships', () => {
    expect(runCli(createFakeRepo({ packages: [host, unlicensed()], importers: production, exceptions: line() })).code).toBe(0);
  });

  it('accepts a path of two steps, each the only dependent of the next', () => {
    const outer = pkg('outer', 'MIT', { dependencies: { host: '1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [outer, host, unlicensed()], importers: { '.': { dependencies: { outer: '1.0.0' } } }, exceptions: line('outer@1.0.0 > host@1.0.0') }));
    expect(result.code).toBe(0);
  });

  it('refuses another package under the Unlicense when a different one is listed', () => {
    const other = pkg('another', 'Unlicense');
    const both = pkg('host', 'MIT', { dependencies: { subject: '1.0.0', another: '1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [both, unlicensed(), other], importers: production, exceptions: line() }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('another@1.0.0: licence Unlicense is allowed only for an exact package version');
    expect(result.err).not.toContain('subject@1.0.0: licence');
  });

  it('refuses a new version of the listed package until that version is listed', () => {
    const result = runCli(createFakeRepo({ packages: [pkg('host', 'MIT', { dependencies: { subject: '1.0.1' } }), unlicensed({ version: '1.0.1' })], importers: production, exceptions: line() }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.1: licence Unlicense is allowed only for an exact package version');
    expect(result.err).toContain('line 1: names subject@1.0.0, which is not in the resolved tree');
  });

  it('refuses a new path: a second package that depends on the listed one', () => {
    const second = pkg('second', 'MIT', { dependencies: { subject: '1.0.0' } });
    const result = runCli(createFakeRepo({ packages: [host, second, unlicensed()], importers: { '.': { dependencies: { host: '1.0.0', second: '1.0.0' } } }, exceptions: line() }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('subject@1.0.0: is reached through a path other than host@1.0.0 > subject@1.0.0');
  });

  it('refuses a new path from a workspace package that depends directly on the listed package or on a middle step', () => {
    const outer = pkg('outer', 'MIT', { dependencies: { host: '1.0.0' } });
    for (const direct of ['subject', 'host'] as const) {
      const lib = JSON.stringify({ name: 'lib', version: '1.0.0', dependencies: { [direct]: '1.0.0' } });
      const importersOf = { '.': { dependencies: { outer: '1.0.0' } }, 'packages/lib': { dependencies: { [direct]: '1.0.0' } } };
      const result = runCli(createFakeRepo({ packages: [outer, host, unlicensed()], importers: importersOf, files: { 'packages/lib/package.json': lib }, exceptions: line('outer@1.0.0 > host@1.0.0') }));
      expect(result.code).toBe(1);
      expect(result.err).toContain('is reached through a path other than outer@1.0.0 > host@1.0.0 > subject@1.0.0');
    }
  });

  it('refuses a path that does not match the line, and a line whose path starts at a package that is not in the tree', () => {
    const wrong = runCli(createFakeRepo({ packages: [host, unlicensed()], importers: production, exceptions: line('elsewhere@1.0.0') }));
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain('subject@1.0.0: is reached through a path other than elsewhere@1.0.0 > subject@1.0.0');
    const middle = pkg('middle', 'MIT', { dependencies: { subject: '1.0.0' } });
    const outer = pkg('outer', 'MIT', { dependencies: { host: '1.0.0', middle: '1.0.0' } });
    const split = runCli(createFakeRepo({ packages: [outer, host, middle, unlicensed()], importers: { '.': { dependencies: { outer: '1.0.0' } } }, exceptions: line('outer@1.0.0 > host@1.0.0') }));
    expect(split.err).toContain('is reached through a path other than outer@1.0.0 > host@1.0.0 > subject@1.0.0');
  });

  it('refuses a line for the Unlicense with no path, and a line whose package declares another licence', () => {
    const missing = runCli(createFakeRepo({ packages: [host, unlicensed()], importers: production, exceptions: 'subject@1.0.0 | Unlicense | approved 2026-12-03 | a reason\n' }));
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('line 1: must read: name@version | Unlicense | approved YYYY-MM-DD | reason | via name@version > name@version');
    const other = runCli(createFakeRepo({ packages: [host, pkg('subject', 'MIT')], importers: production, exceptions: line() }));
    expect(other.code).toBe(1);
    expect(other.err).toContain('line 1: names subject@1.0.0, whose licence is not Unlicense');
  });
});
