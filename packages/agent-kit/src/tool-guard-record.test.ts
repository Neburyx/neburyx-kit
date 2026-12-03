import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GUARDED_PACKAGES, lockVersions, pinProblems, recordMismatches, recordProblems, updateRecord } from './testing/index.ts';

const here = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const recordPath = fileURLToPath(new URL('../tool-guard-versions.json', import.meta.url));
const manifestPath = fileURLToPath(new URL('../package.json', import.meta.url));
const updating = process.env['AGENT_KIT_UPDATE_TOOL_GUARD'] === '1';

/** The version of a package as installed: the direct dependencies from this package, the peers deepagents resolves through, from deepagents itself. */
function installedVersion(name: string, direct: boolean): string {
  const from = direct ? here : createRequire(here.resolve('deepagents/package.json'));
  const manifest: { version: string } = from(`${name}/package.json`);
  return manifest.version;
}

const DIRECT = ['deepagents', 'langchain', '@langchain/core'];
const PEERS = ['@langchain/langgraph', '@langchain/langgraph-checkpoint', '@langchain/langgraph-sdk', 'langsmith'];

const lockOf = (versions: Record<string, string[]>): string =>
  `lockfileVersion: '9.0'\n\npackages:\n\n${Object.entries(versions)
    .flatMap(([name, list]) => list.map((version) => `  ${name.startsWith('@') ? `'${name}@${version}'` : `${name}@${version}`}:\n    resolution: {integrity: x}\n`))
    .join('\n')}\nsnapshots:\n\n  other@9.9.9:\n    dependencies:\n      ${GUARDED_PACKAGES[0]}: 9.9.9\n`;
const resolvingTo = (version: string): Record<string, string[]> => Object.fromEntries(GUARDED_PACKAGES.map((name) => [name, [version]]));
const same = Object.fromEntries(GUARDED_PACKAGES.map((name) => [name, '1.0.0']));

describe('the record of the versions the allowlist suite was run against', () => {
  it('names the package and both versions of a hand-edited record that does not match what is installed', () => {
    expect(recordMismatches({ deepagents: '1.2.3' }, { deepagents: '9.9.9' })).toEqual(["deepagents: recorded 1.2.3, installed 9.9.9; run the guard's update mode so that the allowlist suite is run against the new version"]);
    expect(recordMismatches({}, { langsmith: '0.13.1' })[0]).toContain('recorded nothing');
  });

  it('guards the framework packages and the peers deepagents resolves through, and none of the provider packages', () => {
    expect([...GUARDED_PACKAGES]).toEqual([...DIRECT, ...PEERS]);
    expect(GUARDED_PACKAGES.some((name) => /anthropic|openai/.test(name))).toBe(false);
  });

  it.skipIf(updating)('matches the installed versions of the guarded packages and of the peers deepagents resolves through', () => {
    const record: { versions: Record<string, string> } = JSON.parse(readFileSync(recordPath, 'utf8'));
    const installed = Object.fromEntries([...DIRECT.map((name) => [name, installedVersion(name, true)]), ...PEERS.map((name) => [name, installedVersion(name, false)])]);
    expect(recordMismatches(record.versions, installed)).toEqual([]);
  });

  it('fails a package that resolves to another version than the record, naming the package and both versions', () => {
    expect(recordProblems(same, lockOf({ ...resolvingTo('1.0.0'), langsmith: ['2.0.0'] }))).toEqual([expect.stringContaining('langsmith: recorded 1.0.0, resolved 2.0.0 in pnpm-lock.yaml; run the guarded suites and the update mode')]);
  });

  it('fails a peer that moves in the lockfile alone, and one that resolves to two versions or to none', () => {
    expect(recordProblems(same, lockOf({ ...resolvingTo('1.0.0'), '@langchain/langgraph': ['1.0.1'] }))[0]).toContain('@langchain/langgraph: recorded 1.0.0, resolved 1.0.1');
    expect(recordProblems(same, lockOf({ ...resolvingTo('1.0.0'), langsmith: ['1.0.0', '1.0.1'] }))[0]).toContain('langsmith resolves to 1.0.0 and 1.0.1');
    const missing = resolvingTo('1.0.0');
    delete missing['deepagents'];
    expect(recordProblems(same, lockOf(missing))[0]).toContain('deepagents resolves to no version');
  });

  it('passes when the record matches what the lockfile resolves, and reads only the packages block', () => {
    const lock = lockOf(resolvingTo('1.0.0'));
    expect(recordProblems(same, lock)).toEqual([]);
    expect(lockVersions(lock).get('deepagents')).toEqual(['1.0.0']);
    expect(lockVersions(lock).get('other')).toBeUndefined();
  });

  it('fails a range in the package file, for each of the three direct packages, and a missing one, and passes the exact versions', () => {
    const file = (ranges: Record<string, string>) => JSON.stringify({ dependencies: ranges });
    const exact: Record<string, string> = { deepagents: '1.17.0', langchain: '1.6.7', '@langchain/core': '1.5.0' };
    expect(pinProblems(file(exact))).toEqual([]);
    for (const [name, version] of Object.entries(exact)) expect(pinProblems(file({ ...exact, [name]: `^${version}` }))).toEqual([`${name} is "^${version}" in the agent kit's package.json: pin an exact version`]);
    expect(pinProblems(file({}))).toHaveLength(3);
  });

  it('update mode leaves the record unchanged when a guarded suite fails, and writes the resolved versions in order when all passed', () => {
    const lock = lockOf(resolvingTo('2.0.0'));
    const written: string[] = [];
    expect(updateRecord({ suitesPassed: () => false, lockText: lock, write: (text) => written.push(text) })).toEqual({ written: false, problems: ['a guarded suite failed: the record is left unchanged'] });
    expect(written).toEqual([]);
    expect(updateRecord({ suitesPassed: () => true, lockText: lock, write: (text) => written.push(text) })).toEqual({ written: true, problems: [] });
    const record: { versions: Record<string, string> } = JSON.parse(written[0] ?? '');
    expect(Object.keys(record.versions)).toEqual([...GUARDED_PACKAGES]);
    expect(record.versions['deepagents']).toBe('2.0.0');
  });

  it('update mode refuses to write when a guarded package resolves to no version or to several, and never runs the suites then', () => {
    const written: string[] = [];
    let ran = false;
    const several = updateRecord({ suitesPassed: () => (ran = true), lockText: lockOf({ ...resolvingTo('2.0.0'), langsmith: ['2.0.0', '2.0.1'] }), write: (text) => written.push(text) });
    expect(several).toEqual({ written: false, problems: ['langsmith resolves to 2.0.0 and 2.0.1 in pnpm-lock.yaml: it must resolve to exactly one version'] });
    const none = resolvingTo('2.0.0');
    delete none['deepagents'];
    expect(updateRecord({ suitesPassed: () => (ran = true), lockText: lockOf(none), write: (text) => written.push(text) }).problems).toEqual(['deepagents resolves to no version in pnpm-lock.yaml: it must resolve to exactly one version']);
    expect(written).toEqual([]);
    expect(ran).toBe(false);
  });

  it.skipIf(updating)('holds on the real repository: exact pins in the package file and a record that matches the lockfile', () => {
    expect(pinProblems(readFileSync(manifestPath, 'utf8'))).toEqual([]);
    const record: { versions: Record<string, string> } = JSON.parse(readFileSync(recordPath, 'utf8'));
    expect(recordProblems(record.versions, readFileSync(`${root}pnpm-lock.yaml`, 'utf8'))).toEqual([]);
  });

  it('keeps the writing script outside src and the pure functions in src/testing', () => {
    const scripts = readdirSync(fileURLToPath(new URL('../scripts/', import.meta.url)));
    expect(scripts).toContain('update-tool-guard.ts');
    expect(readdirSync(fileURLToPath(new URL('./testing/', import.meta.url)))).toContain('guard-record.ts');
    expect(readFileSync(fileURLToPath(new URL('./testing/guard-record.ts', import.meta.url)), 'utf8')).not.toMatch(/node:(fs|child_process)/);
  });
});
