import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPackageBoundary, checkPackageBoundary } from '@neburyx-kit/package-boundary';
import { describe, expect, it } from 'vitest';

// The check type-checks the SDK declarations the package reaches, which takes longer than the default under a busy full run.
const BOUNDARY_TIMEOUT_MS = 60_000;

it('keeps the package inside the provider boundary', () => {
  assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'provider' });
}, BOUNDARY_TIMEOUT_MS);

describe('the provider boundary check', () => {
  const bad: readonly (readonly [string, string])[] = [
    ['a file module', "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;\n"],
    ['a process module', "import { execSync } from 'node:child_process';\nexport const run = execSync;\n"],
    ['a read of the process environment', `export const key = ${['process', 'env'].join('.')}.SOME_VARIABLE;\n`],
    ['a product package', "import type { Anything } from '@neburyx/contracts';\nexport type Held = Anything;\n"],
  ];

  it.each(bad)('refuses a source file with %s', (_name, source) => {
    const root = mkdtempSync(join(tmpdir(), 'boundary-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@neburyx-kit/llm-providers', version: '0.0.0' }));
      writeFileSync(join(root, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { noEmit: true }, include: ['src'], exclude: ['src/testing/**', 'src/**/*.test.ts'] }));
      writeFileSync(join(root, 'src', 'index.ts'), source);
      expect(checkPackageBoundary({ packageDir: root, kind: 'provider', repoRoot: root }).length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
