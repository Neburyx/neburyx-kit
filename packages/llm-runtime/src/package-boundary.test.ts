import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPackageBoundary, checkPackageBoundary } from '@neburyx-kit/package-boundary';
import { describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

it('keeps the package inside its boundary', () => {
  assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'core' });
});

describe('the boundary check', () => {
  const bad: readonly (readonly [string, string])[] = [
    ['a file module', "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;\n"],
    ['a network module', "import http from 'node:http';\nexport default http;\n"],
    ['a product package', "import type { Anything } from '@neburyx/contracts';\nexport type Held = Anything;\n"],
    ['a provider package', "import { ChatAnthropic } from '@langchain/anthropic';\nexport const model = ChatAnthropic;\n"],
  ];

  it.each(bad)('refuses a source file that imports %s', (_name, source) => {
    const root = mkdtempSync(join(tmpdir(), 'boundary-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@neburyx-kit/sample', version: '0.0.0' }));
      writeFileSync(join(root, 'tsconfig.build.json'), JSON.stringify({ compilerOptions: { noEmit: true }, include: ['src'], exclude: ['src/testing/**', 'src/**/*.test.ts'] }));
      writeFileSync(join(root, 'src', 'index.ts'), source);
      expect(checkPackageBoundary({ packageDir: root, kind: 'core', repoRoot: root }).length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
