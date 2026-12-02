import { resolve } from 'node:path';
import { checkRepoStructure } from './structure.ts';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const violations = checkRepoStructure(repoRoot);
if (violations.length > 0) {
  process.stderr.write(`${violations.map((entry) => `${entry.file}: ${entry.message}`).join('\n')}\n`);
  process.exit(1);
}
