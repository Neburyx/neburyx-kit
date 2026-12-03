import { fileURLToPath } from 'node:url';
import { assertPackageBoundary } from '@neburyx-kit/package-boundary';
import { it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

it('keeps the package inside its boundary', () => {
  assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'core' });
});
