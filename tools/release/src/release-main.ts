import { EXIT_COULD_NOT_RUN, resumeRelease, startRelease, type ReleaseResult } from './release.ts';

const USAGE = `usage:
  release-main.ts run --hooks <folder> --package <folder> [--schemas <folder>] --candidate-ref <branch> --tag <name> --state <folder>
  release-main.ts resume --state <folder> --review <file>`;

function option(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

function runCommand(args: readonly string[]): ReleaseResult | undefined {
  const [command] = args;
  const stateDir = option(args, '--state');
  if (stateDir === undefined) return undefined;
  if (command === 'resume') {
    const reviewFile = option(args, '--review');
    return reviewFile === undefined ? undefined : resumeRelease({ stateDir, reviewFile });
  }
  const hooksDir = option(args, '--hooks');
  const packageDir = option(args, '--package');
  const candidateRef = option(args, '--candidate-ref');
  const tagName = option(args, '--tag');
  if (command !== 'run' || hooksDir === undefined || packageDir === undefined || candidateRef === undefined || tagName === undefined) return undefined;
  return startRelease({ repoRoot: process.cwd(), hooksDir, packageDir, schemasDir: option(args, '--schemas'), candidateRef, tagName, stateDir });
}

const result = runCommand(process.argv.slice(2));
if (result === undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(EXIT_COULD_NOT_RUN);
}
process.exit(result.exitCode);
