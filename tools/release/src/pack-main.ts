import { PackError } from './errors.ts';
import { packPackage } from './pack.ts';

const USAGE = 'usage: pack-main.ts <package folder> --out <folder> [--schemas <repo-relative folder>]';

function option(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

const args = process.argv.slice(2);
const packageDir = args[0];
const outDir = option(args, '--out');
if (packageDir === undefined || packageDir.startsWith('--') || outDir === undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}
try {
  const result = packPackage({ repoRoot: process.cwd(), packageDir, outDir, schemasDir: option(args, '--schemas') });
  process.stdout.write(`${result.tarball}\nsha256 ${result.sha256}\n`);
} catch (error) {
  if (error instanceof PackError) {
    process.stderr.write(`pack: ${error.message}\n`);
    process.exit(1);
  }
  const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? ` (${error.code})` : '';
  process.stderr.write(`pack: an unexpected error stopped the pack${code}\n`);
  process.exit(2);
}
