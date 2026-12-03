import type { ToolDescriptor } from '@neburyx-kit/contracts';

export const ANSWER_TOOL_NAME = 'answer';

export type CatalogueFailureCode = 'answer-tool' | 'lookup-tool' | 'duplicate-name' | 'missing' | 'unexpected';

export interface CatalogueFailure {
  readonly code: CatalogueFailureCode;
  readonly name: string;
}

export interface CatalogueOptions {
  /** The names the catalogue must hold exactly. */
  readonly expected?: readonly string[];
  /** The names that count as lookups; when given they replace the default rule (`lookup` as an underscore-separated part of the name). */
  readonly lookupNames?: readonly string[];
}

const isDefaultLookup = (name: string): boolean => name.split('_').includes('lookup');

/** Lists what a tool catalogue must not hold (the checked answer tool, a lookup, a name twice) and, when `expected` is given, each name it misses or adds. */
export function catalogueFailures(descriptors: readonly ToolDescriptor[], options: CatalogueOptions = {}): CatalogueFailure[] {
  const failures: CatalogueFailure[] = [];
  const seen = new Set<string>();
  for (const { name } of descriptors) {
    if (name === ANSWER_TOOL_NAME) failures.push({ code: 'answer-tool', name });
    if (options.lookupNames === undefined ? isDefaultLookup(name) : options.lookupNames.includes(name)) failures.push({ code: 'lookup-tool', name });
    if (seen.has(name)) failures.push({ code: 'duplicate-name', name });
    seen.add(name);
  }
  if (options.expected !== undefined) {
    for (const name of options.expected) if (!seen.has(name)) failures.push({ code: 'missing', name });
    for (const name of seen) if (!options.expected.includes(name)) failures.push({ code: 'unexpected', name });
  }
  return failures;
}
