import { COUNT_SCOPES, type Finding } from '@neburyx-kit/contracts';
import { AnalysisFaultError } from './errors.ts';
import { evidenceKey } from './prepare.ts';

/** Refuses a finding that cites nothing or a reference the input does not hold, or that states an exact count of the source's total. */
export function checkFindings(findings: readonly Finding[], held: ReadonlySet<string>): void {
  findings.forEach((finding, at) => {
    if (finding.evidence.length === 0) throw new AnalysisFaultError('finding-evidence', `findings.${at}.evidence`);
    finding.evidence.forEach((ref, index) => {
      if (!held.has(evidenceKey(ref))) throw new AnalysisFaultError('finding-evidence', `findings.${at}.evidence.${index}`);
    });
    finding.counts.forEach((count, index) => {
      if (count.count.quality === 'exact' && count.count.scope === COUNT_SCOPES.sourceTotal) throw new AnalysisFaultError('finding-count-scope', `findings.${at}.counts.${index}`);
    });
  });
}
