import { fileURLToPath } from 'node:url';
import { assertPackageBoundary } from '@neburyx-kit/package-boundary';
import { it } from 'vitest';

it('keeps the package inside its boundary', () => {
  assertPackageBoundary({ packageDir: fileURLToPath(new URL('..', import.meta.url)), kind: 'core' });
});
