import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPackageBoundary } from '@neburyx-kit/package-boundary';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Every environment read of the production files of a package folder, whatever the key and however the process is reached: the shared package-boundary check, run as it runs for the one package
 * that may read variables, reports all of them (the check for a core package lets a read of a plain name such as `TZ` pass, which this package may not do either).
 */
const environmentReadsIn = (packageDir: string): string[] =>
  checkPackageBoundary({ packageDir, kind: 'provider' })
    .filter((violation) => violation.message.includes('reads process.env'))
    .map((violation) => `${violation.file}: ${violation.message}`);

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

const sampleReads = (source: string, file = 'src/index.ts'): string[] => {
  const root = mkdtempSync(join(tmpdir(), 'grounded-environment-'));
  made.push(root);
  const packageDir = join(root, 'packages', 'sample');
  mkdirSync(join(packageDir, 'src'), { recursive: true });
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@neburyx-kit/llm-providers', dependencies: {} }));
  writeFileSync(join(packageDir, 'tsconfig.build.json'), JSON.stringify({ exclude: ['src/**/*.test.ts'] }));
  writeFileSync(join(packageDir, file), source);
  return environmentReadsIn(packageDir);
};

describe('the scan of environment reads', () => {
  it.each([
    ['a plain read', "export const zone = process.env['TZ'];"],
    ['a read of a process imported under another name', "import runtimeProcess from 'node:process';\nexport const zone = runtimeProcess.env.TZ;"],
    ['a read through a namespace import', "import * as runtime from 'node:process';\nexport const zone = runtime.env['TZ'];"],
    ['an imported env', "import { env } from 'node:process';\nexport const zone = env.TZ;"],
    ['a destructured env', 'export const { env } = process;'],
    ['a computed key', "export const read = (key: string) => process.env[key];"],
    ['a required process', "const runtime = require('node:process');\nexport const zone = runtime.env.TZ;"],
  ])('catches %s', (_label, source) => {
    expect(sampleReads(source).length).toBeGreaterThan(0);
  });

  it('lets a file with no environment read pass, and a test file read the time zone', () => {
    expect(sampleReads('export const value = 1;')).toEqual([]);
    expect(sampleReads("export const zone = process.env['TZ'];", 'src/zone.test.ts')).toEqual([]);
  });
});

describe('the production sources of the package', () => {
  it('read no environment variable, whatever the name or the way the process is reached', () => {
    expect(environmentReadsIn(fileURLToPath(new URL('..', import.meta.url)))).toEqual([]);
  });
});
