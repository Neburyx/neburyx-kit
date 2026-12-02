import type { z } from 'zod';
import { checkCoverage, coverageSchema } from './coverage.ts';
import { countLabelSchema, countScopeSchema } from './count.ts';
import { amountSchema, checkInstant, checkNode, checkValues, instantSchema, nodeSchema, propertyValueSchema } from './values.ts';
import { aggregateEvidenceRefSchema, elementRefSchema, evidenceRefSchema, storedEvidenceRefSchema } from './references.ts';

export interface SemanticIssue {
  readonly code: string;
  readonly path: string;
}

/** One shape of the contract: its binding and the rules a schema cannot state, which run on a value the binding accepted. */
export interface ShapeEntry {
  readonly binding: z.ZodType;
  readonly semantic?: (input: unknown) => readonly SemanticIssue[];
}

export function defineShape<T>(binding: z.ZodType<T>, semantic?: (value: T) => readonly SemanticIssue[]): ShapeEntry {
  if (semantic === undefined) return { binding };
  return {
    binding,
    semantic: (input) => {
      const parsed = binding.safeParse(input);
      return parsed.success ? semantic(parsed.data) : [];
    },
  };
}

/** Every shape by the name of its schema file. */
export const CONTRACT_SHAPES: Readonly<Record<string, ShapeEntry>> = {
  'count-label': defineShape(countLabelSchema),
  'count-scope': defineShape(countScopeSchema),
  coverage: defineShape(coverageSchema, checkCoverage),
  'element-ref': defineShape(elementRefSchema),
  'evidence-ref': defineShape(evidenceRefSchema),
  'stored-evidence-ref': defineShape(storedEvidenceRefSchema),
  'aggregate-evidence-ref': defineShape(aggregateEvidenceRefSchema),
  amount: defineShape(amountSchema),
  instant: defineShape(instantSchema, checkInstant),
  node: defineShape(nodeSchema, checkNode),
  'property-value': defineShape(propertyValueSchema, (value) => checkValues([value])),
};
