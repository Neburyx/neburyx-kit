export interface Violation {
  readonly subject: string;
  readonly message: string;
}

export function formatViolations(violations: readonly Violation[]): string {
  return violations.map((violation) => `${violation.subject}: ${violation.message}`).join('\n');
}
