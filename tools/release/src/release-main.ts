import { EXIT_COULD_NOT_RUN, resumeRelease, startRelease, type ReleaseResult } from './release.ts';

const USAGE = `usage:
  release-main.ts run --hooks <folder> --package <folder> [--schemas <folder>] --candidate-ref <branch> --tag <name> [--tag-message <text>] [--keep-tag] --state <folder>
  release-main.ts resume --state <folder> --review <file> [--tag-message <text>] [--keep-tag]`;

const VALUE_FLAGS = ['--hooks', '--package', '--schemas', '--candidate-ref', '--tag', '--tag-message', '--state', '--review'];

function option(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

/** A flag that takes a value with none, or with a value that looks like another flag, or, on a run, a kept tag without its own message. */
function malformed(args: readonly string[]): boolean {
  const badValue = VALUE_FLAGS.some((flag) => {
    const index = args.indexOf(flag);
    const value = args[index + 1];
    return index !== -1 && (value === undefined || value.startsWith('--'));
  });
  return badValue || (args[0] === 'run' && args.includes('--keep-tag') && !args.includes('--tag-message'));
}

function runCommand(args: readonly string[]): ReleaseResult | undefined {
  const [command] = args;
  if (malformed(args)) return undefined;
  const stateDir = option(args, '--state');
  if (stateDir === undefined) return undefined;
  if (command === 'resume') {
    const reviewFile = option(args, '--review');
    return reviewFile === undefined ? undefined : resumeRelease({ stateDir, reviewFile, tagMessage: option(args, '--tag-message'), ...(args.includes('--keep-tag') ? { keepTag: true } : {}) });
  }
  const hooksDir = option(args, '--hooks');
  const packageDir = option(args, '--package');
  const candidateRef = option(args, '--candidate-ref');
  const tagName = option(args, '--tag');
  if (command !== 'run' || hooksDir === undefined || packageDir === undefined || candidateRef === undefined || tagName === undefined) return undefined;
  return startRelease({ repoRoot: process.cwd(), hooksDir, packageDir, schemasDir: option(args, '--schemas'), candidateRef, tagName, tagMessage: option(args, '--tag-message'), keepTag: args.includes('--keep-tag'), stateDir });
}

const result = runCommand(process.argv.slice(2));
if (result === undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(EXIT_COULD_NOT_RUN);
}
process.exit(result.exitCode);
