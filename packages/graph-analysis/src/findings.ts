import { COUNT_SCOPES, type ElementRef, type Finding } from '@neburyx-kit/contracts';
import { AnalysisFaultError } from './errors.ts';
import { elementKey, evidenceKey } from './prepare.ts';

const isElement = (value: unknown): value is ElementRef => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  return keys.length === 3 && keys[0] === 'entityType' && keys[1] === 'sourceId' && keys[2] === 'stableId' && Object.values(value).every((part) => typeof part === 'string');
};

/** Every element reference a payload names, with its path. */
function payloadElements(value: unknown, path: string): { readonly ref: ElementRef; readonly path: string }[] {
  if (isElement(value)) return [{ ref: value, path }];
  if (Array.isArray(value)) return value.flatMap((item, index) => payloadElements(item, `${path}.${index}`));
  if (typeof value === 'object' && value !== null) return Object.entries(value).flatMap(([key, item]) => payloadElements(item, `${path}.${key}`));
  return [];
}

/**
 * Refuses a finding that cites nothing or a reference the input does not hold, that names in its payload an element the input does not hold (a node or a
 * link's intermediary), or that states an exact count of the source's total.
 */
export function checkFindings(findings: readonly Finding[], held: ReadonlySet<string>, elements: ReadonlySet<string>): void {
  findings.forEach((finding, at) => {
    payloadElements(finding.payload, `findings.${at}.payload`).forEach(({ ref, path }) => {
      if (!elements.has(elementKey(ref))) throw new AnalysisFaultError('finding-payload', path);
    });
    if (finding.evidence.length === 0) throw new AnalysisFaultError('finding-evidence', `findings.${at}.evidence`);
    finding.evidence.forEach((ref, index) => {
      if (!held.has(evidenceKey(ref))) throw new AnalysisFaultError('finding-evidence', `findings.${at}.evidence.${index}`);
    });
    finding.counts.forEach((count, index) => {
      if (count.count.quality === 'exact' && count.count.scope === COUNT_SCOPES.sourceTotal) throw new AnalysisFaultError('finding-count-scope', `findings.${at}.counts.${index}`);
    });
  });
}
