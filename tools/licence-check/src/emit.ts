import type { CliResult } from './cli.ts';

export function emit(result: CliResult): void {
  process.stdout.write(result.out);
  process.stderr.write(result.err);
  process.exitCode = result.code;
}
