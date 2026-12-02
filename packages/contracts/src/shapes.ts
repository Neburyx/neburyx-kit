import type { z } from 'zod';
import { checkLookupResult, lookupRequestSchema, lookupResultSchema } from './lookup.ts';
import { auditEventSchema, checkAuditEvent, modelCallRecordSchema } from './audit.ts';
import { checkReadResult, operationDescriptorSchema, readRequestSchema, readResultSchema } from './reader.ts';
import { checkEmbeddedSchema } from './json-schema-subset.ts';
import { analysisResultSchema, checkAnalysisResult, checkFinding, checkInputCoverage, findingSchema, inputCoverageSchema } from './analysis.ts';
import { checkDescriptorSchemas, checkToolResultParts, toolDescriptorSchema, toolResultSchema } from './tool.ts';
import { checkCitation, checkReadRecord, checkRankedValues, checkSentenceCitations, citationSchema, rankedValuesSchema, readRecordSchema, sentenceCitationsSchema } from './citation.ts';
import { checkCoverage, coverageSchema } from './coverage.ts';
import { checkCountLabel, countLabelSchema, countScopeSchema } from './count.ts';
import { checkMember, checkEdge, checkIncompleteLink, checkProjection, edgeSchema, incompleteLinkSchema, memberSchema, projectionSchema } from './projection.ts';
import { amountSchema, rankedValueSchema, checkInstant, checkNode, checkValue, instantSchema, nodeSchema, propertyValueSchema } from './values.ts';
import { aggregateEvidenceRefSchema, checkEvidenceRef, derivedEvidenceRefSchema, elementRefSchema, evidenceRefSchema, storedEvidenceRefSchema, viaEvidenceRefSchema } from './references.ts';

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
  'count-label': defineShape(countLabelSchema, checkCountLabel),
  'count-scope': defineShape(countScopeSchema),
  coverage: defineShape(coverageSchema, checkCoverage),
  'element-ref': defineShape(elementRefSchema),
  'evidence-ref': defineShape(evidenceRefSchema, checkEvidenceRef),
  'stored-evidence-ref': defineShape(storedEvidenceRefSchema),
  'aggregate-evidence-ref': defineShape(aggregateEvidenceRefSchema),
  amount: defineShape(amountSchema),
  'tool-descriptor': defineShape(toolDescriptorSchema, checkDescriptorSchemas),
  'tool-result': defineShape(toolResultSchema, checkToolResultParts),
  'input-coverage': defineShape(inputCoverageSchema, checkInputCoverage),
  finding: defineShape(findingSchema, checkFinding),
  'analysis-result': defineShape(analysisResultSchema, checkAnalysisResult),
  'operation-descriptor': defineShape(operationDescriptorSchema, (value) => checkEmbeddedSchema(value.parameters).map((issue) => ({ code: issue.code, path: `parameters.${issue.path}` }))),
  'read-request': defineShape(readRequestSchema),
  'read-result': defineShape(readResultSchema, checkReadResult),
  'model-call-record': defineShape(modelCallRecordSchema),
  'audit-event': defineShape(auditEventSchema, checkAuditEvent),
  'lookup-request': defineShape(lookupRequestSchema),
  'lookup-result': defineShape(lookupResultSchema, checkLookupResult),
  citation: defineShape(citationSchema, checkCitation),
  'ranked-value': defineShape(rankedValueSchema, checkValue),
  'ranked-values': defineShape(rankedValuesSchema, checkRankedValues),
  'read-record': defineShape(readRecordSchema, checkReadRecord),
  'sentence-citations': defineShape(sentenceCitationsSchema, checkSentenceCitations),
  'derived-evidence-ref': defineShape(derivedEvidenceRefSchema),
  'via-evidence-ref': defineShape(viaEvidenceRefSchema, checkEvidenceRef),
  edge: defineShape(edgeSchema, checkEdge),
  'incomplete-link': defineShape(incompleteLinkSchema, checkIncompleteLink),
  member: defineShape(memberSchema, checkMember),
  projection: defineShape(projectionSchema, checkProjection),
  instant: defineShape(instantSchema, checkInstant),
  node: defineShape(nodeSchema, checkNode),
  'property-value': defineShape(propertyValueSchema, checkValue),
};
