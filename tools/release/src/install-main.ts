import { checkEmptyWorkspaceInstall, type InstallArtifact } from './install-check.ts';

const USAGE = 'usage: install-main.ts --artifact <name>@<version>=<sha256>=<tarball> [--artifact ...] [--kit-lockfile <file>] [--suite <package name>] [--with-optional-peers] [--probe <file>]';
const ARTIFACT = /^(@neburyx-kit\/[a-z0-9][a-z0-9._-]*)@([0-9A-Za-z.+-]+)=([0-9a-f]{64})=(.+)$/;

function values(args: readonly string[], flag: string): string[] {
  return args.flatMap((arg, index) => (arg === flag && args[index + 1] !== undefined ? [args[index + 1] ?? ''] : []));
}

function artifactOf(value: string): InstallArtifact[] {
  const match = ARTIFACT.exec(value);
  return match === null ? [] : [{ name: match[1] ?? '', version: match[2] ?? '', sha256: match[3] ?? '', tarball: match[4] ?? '' }];
}

const args = process.argv.slice(2);
const given = values(args, '--artifact');
const artifacts = given.flatMap(artifactOf);
const allowed = new Set(['--artifact', '--kit-lockfile', '--suite', '--probe', '--with-optional-peers']);
const flags = args.filter((arg) => arg.startsWith('--'));
if (artifacts.length === 0 || artifacts.length !== given.length || flags.some((flag) => !allowed.has(flag)) || values(args, '--kit-lockfile').length > 1 || values(args, '--probe').length > 1) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}
const result = checkEmptyWorkspaceInstall({ artifacts, kitLockfile: values(args, '--kit-lockfile')[0], suite: values(args, '--suite'), withOptionalPeers: args.includes('--with-optional-peers'), probeFile: values(args, '--probe')[0] });
process.stdout.write(`${result.lines.join('\n')}\n`);
process.exit(result.exitCode);
