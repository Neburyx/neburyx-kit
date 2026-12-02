import { createHash } from 'node:crypto';
import { readInsideBuffer } from './contained.ts';
import type { Violation } from './violation.ts';

export const LICENSE_FILE = 'LICENSE';
export const APACHE_2_0_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';

export function checkLicenceFile(root: string): Violation[] {
  const bytes = readInsideBuffer(root, LICENSE_FILE);
  if (bytes === undefined) return [{ subject: LICENSE_FILE, message: 'is missing' }];
  const digest = createHash('sha256').update(bytes).digest('hex');
  return digest === APACHE_2_0_SHA256 ? [] : [{ subject: LICENSE_FILE, message: 'is not the unmodified Apache License, Version 2.0' }];
}
