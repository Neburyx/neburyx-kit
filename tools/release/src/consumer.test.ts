import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { graphDifferences, closureEdges, identitiesIn, missingFromNotice } from './graph.ts';
import { packPackage } from './pack.ts';
import { listTarballMembers } from './tarball.ts';
import { git, makeFolder, removeFolders } from './test-support.ts';

const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TIMEOUT = 240_000;
const MARKER = 'marker-never-printed-9137';

interface Outcome {
  readonly status: number;
  readonly output: string;
  readonly stderr: string;
}

let tarball = '';
let members: string[] = [];
let plain = '';
let withAjv = '';

function run(command: string, args: readonly string[], cwd: string): Outcome {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8' });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}`, stderr: result.stderr };
}

function installConsumer(extra: readonly string[]): string {
  const folder = makeFolder('kit-release-consumer-');
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  for (const spec of [tarball, ...extra]) {
    const installed = run('pnpm', ['add', '--offline', spec], folder);
    if (installed.status !== 0) throw new Error(`the consumer install failed: ${installed.output}`);
  }
  return folder;
}

const installed = (folder: string): string => join(folder, 'node_modules', '@neburyx-kit', 'contracts');

function typecheck(folder: string, file: string, source: string): Outcome {
  writeFileSync(join(folder, file), source);
  writeFileSync(join(folder, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2023', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true, skipLibCheck: false, types: [] }, include: [file] }));
  return run(process.execPath, [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', 'tsconfig.json'], folder);
}

beforeAll(() => {
  tarball = packPackage({ repoRoot: KIT_ROOT, packageDir: 'packages/contracts', outDir: makeFolder('kit-release-out-'), schemasDir: 'schemas' }).tarball;
  members = listTarballMembers(tarball);
  plain = installConsumer([]);
  withAjv = installConsumer(['ajv@8.20.0']);
}, TIMEOUT);

afterAll(removeFolders);

describe('the packed contracts package', () => {
  it('holds every tracked schema and fixture file and no source, test or config file', () => {
    const tracked = git(KIT_ROOT, ['ls-files', 'schemas']).split('\n').filter((line) => line !== '');
    expect(tracked.length).toBeGreaterThan(100);
    for (const path of tracked) expect(members, path).toContain(`package/${path}`);
    expect(members.filter((member) => member.startsWith('package/schemas/'))).toHaveLength(tracked.length);
    expect(members.filter((member) => /\.test\.|tsconfig|node_modules|\/src\//.test(member) || (member.endsWith('.ts') && !member.endsWith('.d.ts')))).toEqual([]);
    for (const required of ['package/package.json', 'package/README.md', 'package/CHANGELOG.md', 'package/LICENSE', 'package/NOTICE', 'package/dist/index.js', 'package/dist/index.d.ts', 'package/dist/testing/index.js', 'package/dist/testing/index.d.ts', 'package/dist/testing/run.js']) expect(members).toContain(required);
  });

  it('exports the entry point and ./testing only, depends on zod only and takes Ajv as an optional peer at the exact development pin', () => {
    const manifest = JSON.parse(readFileSync(join(installed(plain), 'package.json'), 'utf8'));
    expect(Object.keys(manifest.exports)).toEqual(['.', './testing']);
    expect(Object.keys(manifest.dependencies)).toEqual(['zod']);
    const source = JSON.parse(readFileSync(join(KIT_ROOT, 'packages/contracts/package.json'), 'utf8'));
    expect(manifest.peerDependencies).toEqual({ ajv: source.devDependencies.ajv });
    expect(manifest.peerDependenciesMeta).toEqual({ ajv: { optional: true } });
  });

  it('imports under Node without Ajv and reads a shipped schema and fixture from the installed folder', () => {
    const folder = installed(plain);
    const fixtureFile = members.find((member) => member.startsWith('package/schemas/fixtures/count-label/valid/'))?.split('/').pop() ?? '';
    writeFileSync(
      join(plain, 'probe.mjs'),
      `import { readFileSync } from 'node:fs';
import { COUNT_SCOPES, parseCountLabel } from '@neburyx-kit/contracts';
const schema = JSON.parse(readFileSync(${JSON.stringify(join(folder, 'schemas', 'count-label.schema.json'))}, 'utf8'));
const fixture = JSON.parse(readFileSync(${JSON.stringify(join(folder, 'schemas', 'fixtures', 'count-label', 'valid', fixtureFile))}, 'utf8'));
console.log(JSON.stringify({ id: schema.$id, ok: parseCountLabel(fixture).ok, scope: COUNT_SCOPES.input }));
`,
    );
    const outcome = run(process.execPath, ['probe.mjs'], plain);
    expect(outcome.status, outcome.output).toBe(0);
    expect(JSON.parse(outcome.output.trim())).toEqual({ id: 'https://neburyx-kit.example/schemas/count-label', ok: true, scope: 'input' });
  });

  it('typechecks a consumer against the declarations of the entry point', () => {
    const outcome = typecheck(plain, 'probe.ts', `import { parseCountLabel, type CountLabel } from '@neburyx-kit/contracts';
const result = parseCountLabel({ quality: 'exact', value: 1, scope: 'input' });
export const label: CountLabel | undefined = result.ok ? result.value : undefined;
`);
    expect(outcome.status, outcome.output).toBe(0);
  });

  it('refuses ./testing clearly when Ajv is not installed', () => {
    writeFileSync(join(plain, 'testing-probe.mjs'), "await import('@neburyx-kit/contracts/testing');\n");
    const outcome = run(process.execPath, ['testing-probe.mjs'], plain);
    expect(outcome.status).not.toBe(0);
    expect(outcome.output).toContain('ajv');
  });

  it('leaves no build output in the checkout', () => {
    expect(existsSync(join(KIT_ROOT, 'packages/contracts/dist'))).toBe(false);
    expect(readFileSync(join(KIT_ROOT, 'packages/contracts/package.json'), 'utf8')).toContain('"./src/index.ts"');
  });
});

describe('the ./testing export of the installed package', () => {
  it('has typed declarations for the contract suite, and the main entry exports none of its names', () => {
    const outcome = typecheck(withAjv, 'testing-probe.ts', `import * as main from '@neburyx-kit/contracts';
import { runContractSuite, runHarness, listFixtures, defaultSchemasFolder, type HarnessProblem } from '@neburyx-kit/contracts/testing';
export const problems: HarnessProblem[] = runContractSuite();
export const folder: string = defaultSchemasFolder();
export const names = [runHarness, listFixtures, Object.keys(main)];
`);
    expect(outcome.status, outcome.output).toBe(0);
    writeFileSync(join(withAjv, 'names.mjs'), "import * as main from '@neburyx-kit/contracts';\nconsole.log(['runContractSuite', 'runHarness', 'listFixtures', 'defaultSchemasFolder'].filter((name) => name in main).length);\n");
    expect(run(process.execPath, ['names.mjs'], withAjv).output.trim()).toBe('0');
  });

  it('finds the shipped schemas and passes the whole suite from a folder outside the checkout', () => {
    writeFileSync(join(withAjv, 'suite.mjs'), "import { runContractSuite, defaultSchemasFolder } from '@neburyx-kit/contracts/testing';\nconsole.log(JSON.stringify({ problems: runContractSuite(), folder: defaultSchemasFolder() }));\n");
    const outcome = run(process.execPath, ['suite.mjs'], withAjv);
    expect(outcome.status, outcome.output).toBe(0);
    expect(JSON.parse(outcome.output.trim())).toEqual({ problems: [], folder: realpathSync(join(installed(withAjv), 'schemas')) });
  });

  it('exits 0 from the shipped suite script on a clean install', () => {
    const outcome = run(process.execPath, [join(installed(withAjv), 'dist', 'testing', 'run.js')], withAjv);
    expect(outcome.status, outcome.output).toBe(0);
    expect(outcome.output).toContain('no problems');
  });

  it('exits non-zero naming the shape and fixture when a shipped fixture is broken, and never prints the fixture text', () => {
    const shape = 'count-label';
    const schemas = join(installed(withAjv), 'schemas');
    const folder = makeFolder('kit-release-schemas-');
    for (const entry of readdirSync(schemas)) if (entry !== 'fixtures') copyFileSync(join(schemas, entry), join(folder, entry));
    for (const kind of readdirSync(join(schemas, 'fixtures', shape))) {
      mkdirSync(join(folder, 'fixtures', shape, kind), { recursive: true });
      for (const file of readdirSync(join(schemas, 'fixtures', shape, kind))) copyFileSync(join(schemas, 'fixtures', shape, kind, file), join(folder, 'fixtures', shape, kind, file));
    }
    writeFileSync(join(folder, 'fixtures', shape, 'valid', 'zz-broken.json'), `{"scope": "${MARKER}", `);
    const outcome = run(process.execPath, [join(installed(withAjv), 'dist', 'testing', 'run.js'), '--schemas', folder], withAjv);
    expect(outcome.status).toBe(1);
    expect(outcome.stderr).toContain(`${shape}: zz-broken.json is not valid JSON`);
    expect(outcome.output).not.toContain(MARKER);
  });

  it('resolves the Ajv graph and the zod graph exactly as the kit lockfile records them, with every package in NOTICE', () => {
    const kit = readFileSync(join(KIT_ROOT, 'pnpm-lock.yaml'), 'utf8');
    const consumer = readFileSync(join(withAjv, 'pnpm-lock.yaml'), 'utf8');
    const roots = ['ajv@8.20.0', 'zod@4.6.7'];
    expect(graphDifferences(kit, consumer, roots)).toEqual([]);
    expect(missingFromNotice(identitiesIn(closureEdges(kit, roots)), readFileSync(join(KIT_ROOT, 'NOTICE'), 'utf8'))).toEqual([]);
  });

  it('reports a version that exists elsewhere in the kit lockfile but on another dependency path', () => {
    const kit = readFileSync(join(KIT_ROOT, 'pnpm-lock.yaml'), 'utf8');
    const swapped = kit.replace('      json-schema-traverse: 1.0.0\n      require-from-string: 2.0.2', '      json-schema-traverse: 0.4.1\n      require-from-string: 2.0.2');
    expect(swapped).not.toBe(kit);
    const differences = graphDifferences(kit, swapped, ['ajv@8.20.0']);
    expect(differences).toContain('missing ajv@8.20.0>json-schema-traverse@1.0.0');
    expect(differences).toContain('unexpected ajv@8.20.0>json-schema-traverse@0.4.1');
  });
});
