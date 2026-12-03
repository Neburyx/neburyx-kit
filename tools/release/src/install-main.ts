import { checkEmptyWorkspaceInstall, type InstallArtifact } from './install-check.ts';

const USAGE = 'usage: install-main.ts --artifact <sha256>=<tarball> [--artifact ...] [--kit-lockfile <file>] [--suite <package name>] [--probe <file>]';

function values(args: readonly string[], flag: string): string[] {
  return args.flatMap((arg, index) => (arg === flag && args[index + 1] !== undefined ? [args[index + 1] ?? ''] : []));
}

const args = process.argv.slice(2);
const artifacts: InstallArtifact[] = values(args, '--artifact').flatMap((value) => {
  const [sha256, ...rest] = value.split('=');
  return sha256 === undefined || rest.length === 0 ? [] : [{ sha256, tarball: rest.join('=') }];
});
if (artifacts.length === 0 || artifacts.length !== values(args, '--artifact').length) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}
const result = checkEmptyWorkspaceInstall({ artifacts, kitLockfile: values(args, '--kit-lockfile')[0], suite: values(args, '--suite'), probeFile: values(args, '--probe')[0] });
process.stdout.write(`${result.lines.join('\n')}\n`);
process.exit(result.exitCode);
