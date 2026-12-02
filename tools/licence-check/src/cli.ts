import { runCheck } from './check.ts';
import { formatViolations } from './violation.ts';

export interface CliResult {
  readonly code: 0 | 1 | 2;
  readonly out: string;
  readonly err: string;
}

export function runCli(root: string): CliResult {
  try {
    const result = runCheck(root);
    if (result.violations.length > 0) return { code: 1, out: '', err: `${formatViolations(result.violations)}\n` };
    return { code: 0, out: `licence check: ${result.packageCount} packages in the resolved tree\n`, err: '' };
  } catch (error) {
    return { code: 2, out: '', err: `licence check could not finish: ${error instanceof Error ? error.message : String(error)}\n` };
  }
}
