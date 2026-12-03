import { COUNT_SCOPES, SKIP_CODES, parseAnalysisResult, type AnalysisResult, type Completion, type Finding, type InputCoverage, type JsonObject, type Projection, type SkipCode } from '@neburyx-kit/contracts';
import { AnalysisFaultError } from './errors.ts';
import type { Limits } from './limits.ts';
import type { SkippedEntry } from './ledger.ts';

/** The coverage of the projection as the coverage of the input: the same labels, with the scope of `retrieved` set to `input`. */
function inputCoverage(projection: Projection): InputCoverage {
  const { retrieved, notRetrieved, uncounted } = projection.coverage;
  return { scope: COUNT_SCOPES.input, retrieved: { ...retrieved, scope: COUNT_SCOPES.input }, notRetrieved, uncounted };
}

/** A skip entry for a count of the input, or none for a count of zero. */
export const skipEntry = (code: SkipCode, count: number): SkippedEntry[] => (count > 0 ? [{ code, count: { quality: 'exact', value: count, scope: COUNT_SCOPES.input } }] : []);

/** Joins lists of skip entries in the order of the contract's codes. */
export const mergeSkipped = (...lists: readonly (readonly SkippedEntry[])[]): SkippedEntry[] => SKIP_CODES.flatMap((code) => lists.flat().filter((entry) => entry.code === code));

export interface ResultParts {
  readonly algorithm: { readonly name: string; readonly version: string };
  readonly settings: JsonObject;
  readonly limits: Limits;
  readonly projection: Projection;
  readonly findings: readonly Finding[];
  readonly skipped: readonly SkippedEntry[];
  readonly completion: Completion;
}

/** Builds the result and checks it against the contract; a result the contract refuses is a fault of the algorithm, never returned. */
export function buildResult(parts: ResultParts): AnalysisResult {
  const checked = parseAnalysisResult({
    algorithm: parts.algorithm,
    settings: { algorithm: parts.settings, limits: { ...parts.limits } },
    input: inputCoverage(parts.projection),
    findings: [...parts.findings],
    skipped: [...parts.skipped],
    completion: parts.completion,
  });
  if (!checked.ok) throw new AnalysisFaultError('invalid-result', checked.issues[0]?.path ?? '');
  return checked.value;
}
