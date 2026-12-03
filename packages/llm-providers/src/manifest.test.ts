import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageFolder = fileURLToPath(new URL('..', import.meta.url));
const read = (name: string): string => readFileSync(join(packageFolder, name), 'utf8');
const manifest: { license?: string; type?: string; exports?: unknown; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = JSON.parse(read('package.json'));

describe('the package manifest', () => {
  it('is Apache-2.0, a module, and exports its two entry points only', () => {
    expect(manifest.license).toBe('Apache-2.0');
    expect(manifest.type).toBe('module');
    expect(manifest.exports).toEqual({ '.': './src/index.ts', './testing': './src/testing/index.ts' });
  });

  it('pins the third-party dependencies exactly and links the kit packages from the workspace', () => {
    expect(manifest.dependencies).toMatchObject({ '@anthropic-ai/sdk': '1.8.0', '@langchain/anthropic': '1.6.6', '@langchain/openai': '1.8.5', '@langchain/core': '1.5.0', '@neburyx-kit/llm-runtime': 'workspace:*', '@neburyx-kit/contracts': 'workspace:*' });
    expect(manifest.devDependencies).toMatchObject({ '@opentelemetry/api': '1.10.0' });
    for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
      if (!name.startsWith('@neburyx-kit/')) expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('has a changelog and links the versioning document from its README', () => {
    expect(read('CHANGELOG.md')).toMatch(/^# Changelog\n\n## Unreleased/);
    expect(read('README.md')).toContain('](../../docs/versioning.md)');
  });
});
