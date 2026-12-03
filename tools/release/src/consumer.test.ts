import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { packPackage } from './pack.ts';
import { listTarballMembers } from './tarball.ts';
import { git, makeFolder, removeFolders } from './test-support.ts';

const KIT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TIMEOUT = 240_000;

let tarball = '';
let members: string[] = [];
let consumer = '';

function run(command: string, args: readonly string[], cwd: string): { status: number; output: string } {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8' });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

beforeAll(() => {
  tarball = packPackage({ repoRoot: KIT_ROOT, packageDir: 'packages/contracts', outDir: makeFolder('kit-release-out-'), schemasDir: 'schemas' }).tarball;
  members = listTarballMembers(tarball);
  consumer = makeFolder('kit-release-consumer-');
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  const installed = run('pnpm', ['add', '--offline', tarball], consumer);
  if (installed.status !== 0) throw new Error(`the consumer install failed: ${installed.output}`);
}, TIMEOUT);

afterAll(removeFolders);

describe('the packed contracts package', () => {
  it('holds every tracked schema and fixture file and no source, test or config file', () => {
    const tracked = git(KIT_ROOT, ['ls-files', 'schemas']).split('\n').filter((line) => line !== '');
    expect(tracked.length).toBeGreaterThan(100);
    for (const path of tracked) expect(members, path).toContain(`package/${path}`);
    expect(members.filter((member) => member.startsWith('package/schemas/'))).toHaveLength(tracked.length);
    expect(members.filter((member) => /\.test\.|tsconfig|node_modules|\/src\//.test(member) || (member.endsWith('.ts') && !member.endsWith('.d.ts')))).toEqual([]);
    for (const required of ['package/package.json', 'package/README.md', 'package/CHANGELOG.md', 'package/LICENSE', 'package/NOTICE', 'package/dist/index.js', 'package/dist/index.d.ts']) expect(members).toContain(required);
  });

  it('imports under Node and reads a shipped schema and fixture from the installed folder', () => {
    const folder = join(consumer, 'node_modules', '@neburyx-kit', 'contracts');
    writeFileSync(
      join(consumer, 'probe.mjs'),
      `import { readFileSync } from 'node:fs';
import { COUNT_SCOPES, parseCountLabel } from '@neburyx-kit/contracts';
const schema = JSON.parse(readFileSync(${JSON.stringify(join(folder, 'schemas', 'count-label.schema.json'))}, 'utf8'));
const fixture = JSON.parse(readFileSync(${JSON.stringify(join(folder, 'schemas', 'fixtures', 'count-label', 'valid'))} + '/' + process.argv[2], 'utf8'));
const parsed = parseCountLabel(fixture);
console.log(JSON.stringify({ id: schema.$id, ok: parsed.ok, scope: COUNT_SCOPES.input }));
`,
    );
    const fixtureFile = members.find((member) => member.startsWith('package/schemas/fixtures/count-label/valid/'))?.split('/').pop();
    const outcome = run(process.execPath, ['probe.mjs', fixtureFile ?? ''], consumer);
    expect(outcome.status, outcome.output).toBe(0);
    expect(JSON.parse(outcome.output.trim())).toEqual({ id: 'https://neburyx-kit.example/schemas/count-label', ok: true, scope: 'input' });
  });

  it('typechecks a consumer against the declarations', () => {
    writeFileSync(
      join(consumer, 'probe.ts'),
      `import { parseCountLabel, type CountLabel } from '@neburyx-kit/contracts';
const result = parseCountLabel({ quality: 'exact', value: 1, scope: 'input' });
export const label: CountLabel | undefined = result.ok ? result.value : undefined;
`,
    );
    writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2023', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true, skipLibCheck: false, types: [] }, include: ['probe.ts'] }));
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const outcome = run(process.execPath, [tsc, '-p', 'tsconfig.json'], consumer);
    expect(outcome.status, outcome.output).toBe(0);
  });

  it('leaves no build output in the checkout', () => {
    expect(existsSync(join(KIT_ROOT, 'packages/contracts/dist'))).toBe(false);
    expect(readFileSync(join(KIT_ROOT, 'packages/contracts/package.json'), 'utf8')).toContain('"main": "src/index.ts"');
  });
});
