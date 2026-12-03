import type { CountLabel } from '@neburyx-kit/contracts';
import { DEFAULT_LIMITS, LIMIT_NAMES, canonicalJson } from '@neburyx-kit/graph-analysis';
import type { Outcome } from './outcome.ts';

/** A count label with its quality written out, as the library gave it. */
export function formatCount(label: CountLabel): string {
  if (label.quality === 'unknown') return `unknown (${label.scope})`;
  return `${label.quality} ${label.value} (${label.scope})`;
}

function limitsLine(outcome: Outcome): string {
  const set = outcome.request.limits;
  const changed = typeof set === 'object' && set !== null ? Object.keys(set) : [];
  const limits: unknown = outcome.result.settings['limits'];
  const held = new Map<string, unknown>(typeof limits === 'object' && limits !== null && !Array.isArray(limits) ? Object.entries(limits) : []);
  return LIMIT_NAMES.map((name) => `${name} ${String(held.get(name) ?? DEFAULT_LIMITS[name])}${changed.includes(name) ? ' (set for this run)' : ''}`).join(', ');
}

function completionLine(outcome: Outcome): string {
  const { completion } = outcome.result;
  if (completion.status === 'complete') return 'complete';
  if (completion.status === 'refused') return `refused: ${completion.code}`;
  return `partial: ${completion.notDone.map((entry) => (entry.count === undefined ? entry.code : `${entry.code}, ${formatCount(entry.count)}`)).join('; ')}`;
}

/** The text of one demo: what was run, within which limits, what came back with its evidence and coverage, the known answer and each check. */
export function report(outcome: Outcome): string {
  const { result } = outcome;
  const lines = [
    `== ${outcome.title} ==`,
    `algorithm: ${result.algorithm.name} ${result.algorithm.version}`,
    `settings: ${canonicalJson(result.settings['algorithm'] ?? {})}`,
    `limits in force: ${limitsLine(outcome)}`,
    `input coverage: retrieved ${formatCount(result.input.retrieved)}; not retrieved ${formatCount(result.input.notRetrieved)}; uncounted ${result.input.uncounted}`,
    `completion: ${completionLine(outcome)}`,
    `findings: ${result.findings.length}`,
  ];
  for (const [index, finding] of result.findings.entries()) {
    lines.push(`  ${index + 1}. ${canonicalJson(finding.payload)}`);
    lines.push(`     counts: ${finding.counts.map((entry) => `${entry.name} ${formatCount(entry.count)}`).join(', ')}`);
    lines.push(`     evidence (${finding.evidence.length}):`);
    for (const ref of finding.evidence) lines.push(`       ${canonicalJson(ref)}`);
  }
  lines.push(`skipped: ${result.skipped.length === 0 ? 'none' : result.skipped.map((entry) => `${entry.code} ${formatCount(entry.count)}`).join(', ')}`);
  lines.push('known answer:', ...outcome.known.map((line) => `  ${line}`));
  lines.push('checks:', ...outcome.checks.map((check) => `  [${check.ok ? 'ok' : 'FAILED'}] ${check.label}`));
  return lines.join('\n');
}
