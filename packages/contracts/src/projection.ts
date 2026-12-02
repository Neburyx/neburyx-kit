import { z } from 'zod';
import { checkCoverage, coverageSchema } from './coverage.ts';
import { COUNT_SCOPES, checkCountInstants, countLabelSchema } from './count.ts';
import { parseWith, type ParseResult } from './parse.ts';
import { checkCitedRef, aggregateEvidenceRefSchema, derivedEvidenceRefSchema, elementRefSchema, storedEvidenceRefSchema, viaEvidenceRefSchema, type ElementRef, type EvidenceRef } from './references.ts';
import type { SemanticIssue } from './shapes.ts';
import { compareDateTimes, isValidInstant } from './temporal.ts';
import { amountSchema, checkNode, checkValues, instantSchema, nodeSchema, propertyValueSchema } from './values.ts';

export const DIRECTIONS = ['directed', 'undirected'] as const;
export const MEMBER_DATA_STATES = ['none', 'partial', 'complete'] as const;
export const INCOMPLETE_REASONS = ['leg-missing', 'leg-masked', 'leg-unauthorized', 'page-partial'] as const;

const role = z.string().min(1);

/** One physical member of an aggregate, listed only when an authorized, bounded read returned it. */
export const memberSchema = z.strictObject({
  ref: storedEvidenceRefSchema,
  observedAt: instantSchema.optional(),
  validFrom: instantSchema.optional(),
  validTo: instantSchema.optional(),
  amount: amountSchema.optional(),
  values: z.array(propertyValueSchema).optional(),
});
export type AggregateMember = z.infer<typeof memberSchema>;

const sharedEdgeFields = {
  from: elementRefSchema,
  to: elementRefSchema,
  direction: z.enum(DIRECTIONS),
  role: role.optional(),
  observedAt: instantSchema.optional(),
  validFrom: instantSchema.optional(),
  validTo: instantSchema.optional(),
  amount: amountSchema.optional(),
  values: z.array(propertyValueSchema).optional(),
};

const singleEdgeSchema = z.strictObject({ ref: z.discriminatedUnion('form', [storedEvidenceRefSchema, derivedEvidenceRefSchema, viaEvidenceRefSchema]), ...sharedEdgeFields });
const aggregateEdgeSchema = z.strictObject({
  ref: aggregateEvidenceRefSchema,
  ...sharedEdgeFields,
  observedFirst: instantSchema.optional(),
  observedLast: instantSchema.optional(),
  memberCount: countLabelSchema,
  memberData: z.enum(MEMBER_DATA_STATES),
  members: z.array(memberSchema).optional(),
});

/**
 * An edge of a projection. A stored, derived or value-carrying edge is one edge; an aggregate keeps its `memberCount` and says how much of its
 * member data was read. Parallel stored edges are separate edges with their own references.
 */
export const edgeSchema = z.union([singleEdgeSchema, aggregateEdgeSchema]);
export type ProjectionEdge = z.infer<typeof edgeSchema>;

/** An intermediary the host could not turn into a value-carrying link, and why. */
export const incompleteLinkSchema = z.strictObject({ intermediary: elementRefSchema, reasons: z.array(z.enum(INCOMPLETE_REASONS)).min(1) });
export type IncompleteLink = z.infer<typeof incompleteLinkSchema>;

export const projectionSchema = z.strictObject({
  coverage: coverageSchema,
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  incompleteLinks: z.array(incompleteLinkSchema),
});
export type Projection = z.infer<typeof projectionSchema>;

const elementKey = (ref: ElementRef): string => JSON.stringify([ref.sourceId, ref.entityType, ref.stableId]);
const evidenceKey = (ref: EvidenceRef): string => JSON.stringify(ref);

interface Instants {
  readonly observedAt?: string | undefined;
  readonly validFrom?: string | undefined;
  readonly validTo?: string | undefined;
  readonly observedFirst?: string | undefined;
  readonly observedLast?: string | undefined;
}

const INSTANT_FIELDS = ['observedAt', 'validFrom', 'validTo', 'observedFirst', 'observedLast'] as const;

function checkInstants(fields: Instants, prefix: string): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  for (const name of INSTANT_FIELDS) {
    const value = fields[name];
    if (value !== undefined && !isValidInstant(value)) issues.push({ code: 'invalid-instant', path: `${prefix}${name}` });
  }
  const { validFrom, validTo, observedFirst, observedLast } = fields;
  if (validFrom !== undefined && validTo !== undefined && compareDateTimes(validFrom, validTo) > 0) issues.push({ code: 'validity-order', path: `${prefix}validFrom` });
  if (observedFirst !== undefined && observedLast !== undefined && compareDateTimes(observedFirst, observedLast) > 0) issues.push({ code: 'observed-order', path: `${prefix}observedFirst` });
  return issues;
}

/** The rules on one listed member: its instants and its values. */
export const checkMember = (member: AggregateMember): SemanticIssue[] => [...checkInstants(member, ''), ...checkValues(member.values ?? [])];

function checkMembers(edge: Extract<ProjectionEdge, { memberData: unknown }>): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const { memberCount, memberData, members } = edge;
  if (memberCount.scope !== COUNT_SCOPES.members) issues.push({ code: 'member-count-scope-mismatch', path: 'memberCount.scope' });
  if (memberData === 'none' && members !== undefined && members.length > 0) issues.push({ code: 'members-with-none', path: 'members' });
  const exact = memberCount.quality === 'exact' ? memberCount.value : undefined;
  if (memberData === 'partial' && exact !== undefined && (members?.length ?? 0) >= exact) issues.push({ code: 'partial-is-complete', path: 'members' });
  if (memberData === 'complete' && (exact === undefined || exact !== (members?.length ?? 0))) issues.push({ code: 'complete-count-mismatch', path: 'members' });
  const seen = new Set<string>();
  (members ?? []).forEach((member, index) => {
    const key = evidenceKey(member.ref);
    if (seen.has(key)) issues.push({ code: 'duplicate-member', path: `members.${index}.ref` });
    seen.add(key);
    issues.push(...checkMember(member).map((issue) => ({ code: issue.code, path: `members.${index}.${issue.path}` })));
  });
  return issues;
}

/** The rules on one edge that a schema cannot state. */
export function checkEdge(edge: ProjectionEdge): SemanticIssue[] {
  const issues = [...checkInstants(edge, ''), ...checkValues(edge.values ?? []), ...checkCountInstants(edge)];
  if ('memberData' in edge) issues.push(...checkMembers(edge));
  issues.push(...checkCitedRef(edge.ref, 'ref'));
  return issues;
}

export function checkIncompleteLink(link: IncompleteLink): SemanticIssue[] {
  return new Set(link.reasons).size === link.reasons.length ? [] : [{ code: 'duplicate-reason', path: 'reasons' }];
}

function checkNodes(projection: Projection): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const seen = new Set<string>();
  projection.nodes.forEach((node, index) => {
    const key = elementKey(node.ref);
    if (seen.has(key)) issues.push({ code: 'duplicate-node', path: `nodes.${index}.ref` });
    seen.add(key);
    issues.push(...checkNode(node).map((issue) => ({ code: issue.code, path: `nodes.${index}.${issue.path}` })));
  });
  return issues;
}

function intermediaryKeys(projection: Projection): { linked: Set<string>; incomplete: Set<string> } {
  const linked = new Set<string>();
  for (const edge of projection.edges) if (edge.ref.form === 'via') linked.add(elementKey(edge.ref.intermediary));
  return { linked, incomplete: new Set(projection.incompleteLinks.map((link) => elementKey(link.intermediary))) };
}

function checkEdges(projection: Projection): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const nodes = new Set(projection.nodes.map((node) => elementKey(node.ref)));
  const { linked, incomplete } = intermediaryKeys(projection);
  const storedEdges = new Set(projection.edges.filter((edge) => edge.ref.form === 'stored').map((edge) => evidenceKey(edge.ref)));
  const legKeys = new Set(projection.edges.flatMap((edge) => (edge.ref.form === 'via' ? [evidenceKey(edge.ref.firstLeg), evidenceKey(edge.ref.secondLeg)] : [])));
  const seen = new Set<string>();
  projection.edges.forEach((edge, index) => {
    const at = `edges.${index}`;
    issues.push(...checkEdge(edge).map((issue) => ({ code: issue.code, path: `${at}.${issue.path}` })));
    const key = evidenceKey(edge.ref);
    if (seen.has(key)) issues.push({ code: 'duplicate-edge', path: `${at}.ref` });
    seen.add(key);
    for (const end of [edge.from, edge.to]) {
      const endKey = elementKey(end);
      if (incomplete.has(endKey) || linked.has(endKey)) {
        const isLeg = edge.ref.form === 'stored' && (incomplete.has(endKey) || legKeys.has(evidenceKey(edge.ref)));
        issues.push({ code: isLeg ? 'leg-also-edge' : 'dangling-end', path: at });
      } else if (!nodes.has(endKey)) issues.push({ code: 'dangling-end', path: at });
    }
    if (edge.ref.form === 'via' && (storedEdges.has(evidenceKey(edge.ref.firstLeg)) || storedEdges.has(evidenceKey(edge.ref.secondLeg)))) issues.push({ code: 'leg-also-edge', path: `${at}.ref` });
  });
  return issues;
}

function checkIncomplete(projection: Projection): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const { linked } = intermediaryKeys(projection);
  const nodes = new Set(projection.nodes.map((node) => elementKey(node.ref)));
  const seen = new Set<string>();
  projection.incompleteLinks.forEach((link, index) => {
    const key = elementKey(link.intermediary);
    issues.push(...checkIncompleteLink(link).map((issue) => ({ code: issue.code, path: `incompleteLinks.${index}.${issue.path}` })));
    if (seen.has(key)) issues.push({ code: 'duplicate-incomplete', path: `incompleteLinks.${index}.intermediary` });
    seen.add(key);
    if (linked.has(key)) issues.push({ code: 'incomplete-and-linked', path: `incompleteLinks.${index}.intermediary` });
    if (nodes.has(key)) issues.push({ code: 'intermediary-as-node', path: `incompleteLinks.${index}.intermediary` });
  });
  projection.edges.forEach((edge, index) => {
    if (edge.ref.form === 'via' && nodes.has(elementKey(edge.ref.intermediary))) issues.push({ code: 'intermediary-as-node', path: `edges.${index}.ref.intermediary` });
  });
  return issues;
}

/** Every rule on a projection that a schema cannot state: its nodes, its edges, and how its intermediaries are used. */
export const checkProjection = (projection: Projection): SemanticIssue[] => [
  ...checkCoverage(projection.coverage).map((issue) => ({ code: issue.code, path: `coverage.${issue.path}` })),
  ...checkNodes(projection),
  ...checkEdges(projection),
  ...checkIncomplete(projection),
];

export function parseProjection(input: unknown): ParseResult<Projection> {
  const parsed = parseWith(projectionSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkProjection(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
