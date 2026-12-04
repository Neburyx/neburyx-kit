import type { Citation, CountLabel, Coverage, OperationDescriptor, ToolResult } from '@neburyx-kit/contracts';
import { z } from 'zod';
import { EXPAND_COVERAGE_KEY, INVALID_COVERAGE_KEY_CODE, edgeOutput, edgeRef, elementRef, entity, instant, isEdge, text } from './expand-tool.ts';
import type { ReadToolSpec } from './read-dispatch.ts';

export const PATHS_TOOL_NAME = 'find_paths';
export const PATHS_OPERATION_NAME = 'find_paths_between';
export const PATHS_OVER_LIMIT_CODE = 'paths-over-limit';
export const PATHS_DEFAULT_MAX_HOPS = 4;
export const PATHS_MAX_HOPS_CEILING = 8;
export const PATHS_DEFAULT_MAX_PATHS = 10;
export const PATHS_MAX_PATHS_CEILING = 50;

const hops = { type: 'integer', minimum: 1, maximum: PATHS_MAX_HOPS_CEILING } as const;
const pathCount = { type: 'integer', minimum: 1, maximum: PATHS_MAX_PATHS_CEILING } as const;

/**
 * The operation a host registers for `find_paths`: the two entities and the hop and path bounds, closed at every depth, with no field for query text. The host's operation owns authorization, the search and
 * the bounds, and ends a read that stopped at the path limit with a partial result and the code `limit-paths`, or at the hop limit with `limit-path-length`.
 */
export const PATHS_OPERATION: OperationDescriptor = {
  name: PATHS_OPERATION_NAME,
  version: '1.0.0',
  parameters: { type: 'object', properties: { from: entity, to: entity, maxHops: hops, maxPaths: pathCount }, required: ['from', 'to', 'maxHops', 'maxPaths'], additionalProperties: false },
};

export const PATHS_TYPED_VERSION = '1.1.0';
export const PATHS_INVALID_RELATIONSHIP_TYPES_CODE = 'invalid-relationship-types';

/** The relationship types a host passes: at least one, each a non-empty string, none twice. A list an enum cannot be built from is refused when the spec is built, never at a model's call. */
function checkedTypes(types: readonly string[]): readonly string[] {
  if (types.length === 0 || types.some((type) => typeof type !== 'string' || type === '') || new Set(types).size !== types.length) throw new TypeError(`find_paths refused: ${PATHS_INVALID_RELATIONSHIP_TYPES_CODE}`);
  return [...types];
}

const typesProperty = (types: readonly string[]) => ({ type: 'array', maxItems: types.length, items: { type: 'string', enum: [...types] } }) as const;

/**
 * The operation a host registers for `find_paths` when it narrows a search by relationship type: `PATHS_OPERATION` with a required `relationshipTypes` list whose items are one of the given types (at most as many as there are; the embedded schema has no uniqueness keyword, so the tool's argument check refuses a type twice before the operation is reached),
 * under the version `1.1.0`. The tool sends the model's subset, or every given type when the model gave none, so the operation always receives the types the read may follow.
 */
export function pathsOperationFor(relationshipTypes: readonly string[]): OperationDescriptor {
  const types = checkedTypes(relationshipTypes);
  return {
    name: PATHS_OPERATION_NAME,
    version: PATHS_TYPED_VERSION,
    parameters: {
      type: 'object',
      properties: { from: entity, to: entity, maxHops: hops, maxPaths: pathCount, relationshipTypes: typesProperty(types) },
      required: ['from', 'to', 'maxHops', 'maxPaths', 'relationshipTypes'],
      additionalProperties: false,
    },
  };
}

const inputSchema = { type: 'object', properties: { from: entity, to: entity, maxHops: hops, maxPaths: pathCount, continuation: text }, required: ['from', 'to'], additionalProperties: false } as const;

const outputSchema = {
  type: 'object',
  properties: {
    paths: { type: 'array', items: { type: 'object', properties: { nodes: { type: 'array', items: elementRef }, edges: { type: 'array', items: edgeRef } }, required: ['nodes', 'edges'], additionalProperties: false } },
    nodes: { type: 'array', items: { type: 'object', properties: { ref: elementRef, role: text }, required: ['ref'], additionalProperties: false } },
    edges: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: edgeRef,
          from: elementRef,
          to: elementRef,
          direction: { type: 'string', enum: ['directed', 'undirected'] },
          role: text,
          observedAt: instant,
          validFrom: instant,
          validTo: instant,
        },
        required: ['ref', 'from', 'to', 'direction'],
        additionalProperties: false,
      },
    },
    continuation: text,
    coverageKey: { type: 'string', pattern: '^c\\d+$' },
  },
  required: ['nodes', 'edges'],
  additionalProperties: false,
} as const;

export const PATHS_TOOL_DESCRIPTOR = { name: PATHS_TOOL_NAME, version: '1.0.0', kind: 'read', costClass: 'medium', inputSchema, outputSchema } as const;

const entityArgument = z.strictObject({ sourceId: z.string().min(1), entityType: z.string().min(1), stableId: z.string().min(1) });

/** The arguments the model may give. `from` and `to` must be in one source and must differ, which a schema cannot say. */
export const pathArgumentsSchema = z
  .strictObject({
    from: entityArgument,
    to: entityArgument,
    maxHops: z.number().int().min(1).max(PATHS_MAX_HOPS_CEILING).optional(),
    maxPaths: z.number().int().min(1).max(PATHS_MAX_PATHS_CEILING).optional(),
    continuation: z.string().min(1).optional(),
  })
  .refine((args) => args.from.sourceId === args.to.sourceId)
  .refine((args) => key(args.from) !== key(args.to));

/** The descriptor of `find_paths` that offers `relationshipTypes`: the tool's input with an optional list of the given types, under the version `1.1.0`. */
export function pathToolDescriptorFor(relationshipTypes: readonly string[]) {
  const types = checkedTypes(relationshipTypes);
  return { ...PATHS_TOOL_DESCRIPTOR, version: PATHS_TYPED_VERSION, inputSchema: { ...inputSchema, properties: { ...inputSchema.properties, relationshipTypes: typesProperty(types) } } } as const;
}

/** The arguments the model may give when it may narrow by relationship type: those of `pathArgumentsSchema` and an optional `relationshipTypes` of the given types, none twice. */
function typedArgumentsSchema(types: readonly string[]) {
  return z
    .strictObject({
      from: entityArgument,
      to: entityArgument,
      maxHops: z.number().int().min(1).max(PATHS_MAX_HOPS_CEILING).optional(),
      maxPaths: z.number().int().min(1).max(PATHS_MAX_PATHS_CEILING).optional(),
      continuation: z.string().min(1).optional(),
      relationshipTypes: z.array(z.enum(types as [string, ...string[]])).refine((chosen) => new Set(chosen).size === chosen.length).optional(),
    })
    .refine((args) => args.from.sourceId === args.to.sourceId)
    .refine((args) => key(args.from) !== key(args.to));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([name, inner]) => [name, canonical(inner)]));
}
function key(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function distinct<T>(items: readonly T[], keyOf: (item: T) => unknown): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = key(keyOf(item));
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

interface FoundPath {
  readonly nodes: readonly unknown[];
  readonly edges: readonly unknown[];
}

interface Held {
  readonly nodeKeys: ReadonlySet<string>;
  readonly edgeEnds: ReadonlyMap<string, readonly [string, string]>;
}

/** Whether a path the reader gave is a path between `from` and `to` made of the elements the page returned. */
function valid(path: FoundPath, held: Held, from: unknown, to: unknown, maxHops: number): boolean {
  const { nodes, edges } = path;
  if (edges.length < 1 || edges.length > maxHops || nodes.length !== edges.length + 1) return false;
  const nodeKeys = nodes.map(key);
  if (new Set(nodeKeys).size !== nodeKeys.length) return false;
  if (nodeKeys[0] !== key(from) || nodeKeys[nodeKeys.length - 1] !== key(to)) return false;
  if (!nodeKeys.every((id) => held.nodeKeys.has(id))) return false;
  return edges.every((edge, index) => {
    const ends = held.edgeEnds.get(key(edge));
    const before = nodeKeys[index];
    const after = nodeKeys[index + 1];
    return ends !== undefined && before !== undefined && after !== undefined && ((ends[0] === before && ends[1] === after) || (ends[0] === after && ends[1] === before));
  });
}

function pathsOf(data: unknown): FoundPath[] | undefined {
  if (!isRecord(data) || !Array.isArray(data['paths'])) return undefined;
  return data['paths'].flatMap((entry): FoundPath[] => (isRecord(entry) && Array.isArray(entry['nodes']) && Array.isArray(entry['edges']) ? [{ nodes: entry['nodes'], edges: entry['edges'] }] : []));
}

export interface PathToolOptions {
  /**
   * Records the coverage of a result that holds no node and no edge as a coverage record the host can cite, and returns its key (`c` and digits). The tool calls it once for each such result, so two empty
   * results get two keys; the host keeps the record for the evidence set of the answer.
   */
  readonly recordCoverage: (coverage: Coverage) => string;
  /**
   * The relationship types the host allows a search to follow in this source. Given, the model may narrow a search with `relationshipTypes`, a list of these types with none twice; omitted or empty means all of
   * them, and the request always carries the types it follows (the operation to register is `pathsOperationFor(types)`). Not given, the tool has no such argument and the operation is `PATHS_OPERATION`. The list
   * must hold at least one type, each a non-empty string and none twice; building the spec refuses any other list.
   */
  readonly relationshipTypes?: readonly string[];
}

const dropped = (count: number): { readonly code: string; readonly count: CountLabel } => ({ code: PATHS_OVER_LIMIT_CODE, count: { quality: 'exact', value: count, scope: 'page' } });

/**
 * The spec of the `find_paths` read tool, for `dispatch.tool(spec)`. A host registers `PATHS_OPERATION` (or `pathsOperationFor(types)` when it passes `relationshipTypes`), binds `find_paths` to its operation and adds the tool as a starter. Every request states its bounds. The result lists the
 * nodes and edges the reader returned and, when exactly one page was kept, the paths the reader gave that are valid; a stop at a limit is carried as the reader reported it.
 */
export function createPathToolSpec(options: PathToolOptions): ReadToolSpec {
  const types = options.relationshipTypes === undefined ? undefined : checkedTypes(options.relationshipTypes);
  return {
    descriptor: types === undefined ? PATHS_TOOL_DESCRIPTOR : pathToolDescriptorFor(types),
    description: 'Finds the simple paths between two entities of one source, within a hop limit and a path limit. When the result has a continuation, give it back to read the next paths; a result that stopped at a limit says so.',
    schema: types === undefined ? pathArgumentsSchema : typedArgumentsSchema(types),
    toParameters: (args) => ({
      from: args['from'],
      to: args['to'],
      maxHops: args['maxHops'] ?? PATHS_DEFAULT_MAX_HOPS,
      maxPaths: args['maxPaths'] ?? PATHS_DEFAULT_MAX_PATHS,
      ...(types === undefined ? {} : { relationshipTypes: Array.isArray(args['relationshipTypes']) && args['relationshipTypes'].length > 0 ? args['relationshipTypes'] : types }),
    }),
    toContinuation: (args) => (typeof args['continuation'] === 'string' ? args['continuation'] : undefined),
    toResult: (read, args): ToolResult => {
      const nodes = distinct(read.elements.flatMap((element) => (isEdge(element) ? [] : [{ ref: element.ref, ...(element.role === undefined ? {} : { role: element.role }) }])), (node) => node.ref);
      const edges = distinct(read.elements.filter(isEdge).map(edgeOutput), (edge) => edge.ref);
      const held: Held = { nodeKeys: new Set(nodes.map((node) => key(node.ref))), edgeEnds: new Map(edges.map((edge) => [key(edge.ref), [key(edge.from), key(edge.to)] as const])) };
      const maxHops = typeof args['maxHops'] === 'number' ? args['maxHops'] : PATHS_DEFAULT_MAX_HOPS;
      const maxPaths = typeof args['maxPaths'] === 'number' ? args['maxPaths'] : PATHS_DEFAULT_MAX_PATHS;
      const given = pathsOf(read.data)?.filter((path) => valid(path, held, args['from'], args['to'], maxHops));
      const kept = given?.slice(0, maxPaths);
      const over = given === undefined ? 0 : given.length - (kept?.length ?? 0);
      const cited: Citation[] = [...nodes.map((node): Citation => ({ kind: 'element', ref: node.ref })), ...edges.map((edge): Citation => ({ kind: 'element', ref: edge.ref }))];
      const coverageKey = cited.length === 0 ? options.recordCoverage(read.coverage) : undefined;
      if (coverageKey !== undefined && !EXPAND_COVERAGE_KEY.test(coverageKey)) return { status: 'failed', code: INVALID_COVERAGE_KEY_CODE };
      const output = {
        ...(kept === undefined ? {} : { paths: kept.map((path) => ({ nodes: path.nodes, edges: path.edges })) }),
        nodes,
        edges,
        ...(read.continuation === undefined ? {} : { continuation: read.continuation }),
        ...(coverageKey === undefined ? {} : { coverageKey }),
      };
      const citations: Citation[] = coverageKey === undefined ? cited : [{ kind: 'coverage', key: coverageKey }];
      const omitted = [...(read.status === 'partial' ? read.notRead : []), ...(over > 0 ? [dropped(over)] : [])];
      return omitted.length === 0 ? { status: 'ok', output, citations, coverage: read.coverage } : { status: 'partial', output, citations, coverage: read.coverage, omitted };
    },
  };
}

const ends = [{ sourceId: 'fixture', entityType: 'thing', stableId: 'a' }, { sourceId: 'fixture', entityType: 'thing', stableId: 'z' }] as const;

/** The cases a replacement of `find_paths` must pass with `toolContractFailures`: arguments the schemas agree on, valid and invalid. The rules a schema cannot state are in `pathBehaviourFailures`. */
export const PATH_CONTRACT_CASES = {
  descriptor: PATHS_TOOL_DESCRIPTOR,
  valid: [{ from: ends[0], to: ends[1] }, { from: ends[0], to: ends[1], maxHops: 2, maxPaths: 3 }],
  invalid: [
    {},
    { from: ends[0] },
    { from: ends[0], to: { ...ends[1], extra: 'x' } },
    { from: ends[0], to: ends[1], query: 'free text' },
    { from: ends[0], to: ends[1], maxHops: 0 },
    { from: ends[0], to: ends[1], maxHops: PATHS_MAX_HOPS_CEILING + 1 },
    { from: ends[0], to: ends[1], maxPaths: 0 },
    { from: ends[0], to: ends[1], maxPaths: PATHS_MAX_PATHS_CEILING + 1 },
    { from: ends[0], to: ends[1], maxHops: '4' },
    { from: ends[0], to: ends[1], continuation: '' },
  ],
} as const;

/**
 * The cases a replacement of `find_paths` that narrows by relationship type must pass with `toolContractFailures`, for the given types: those of `PATH_CONTRACT_CASES`, a valid subset, a valid empty list and the whole list,
 * and an invalid type that is not one of them, a list that is not an array and an item that is not a string. A type given twice is refused by the tool's argument check but cannot be stated in the embedded schema, so it is not a contract case (the tool's own tests cover it).
 */
export function pathContractCasesFor(relationshipTypes: readonly string[]) {
  const types = checkedTypes(relationshipTypes);
  const first = types[0] as string;
  return {
    descriptor: pathToolDescriptorFor(types),
    valid: [...PATH_CONTRACT_CASES.valid, { from: ends[0], to: ends[1], relationshipTypes: [first] }, { from: ends[0], to: ends[1], relationshipTypes: [] }, { from: ends[0], to: ends[1], relationshipTypes: [...types] }],
    invalid: [
      ...PATH_CONTRACT_CASES.invalid,
      { from: ends[0], to: ends[1], relationshipTypes: ['not-one-of-them'] },
      { from: ends[0], to: ends[1], relationshipTypes: first },
      { from: ends[0], to: ends[1], relationshipTypes: [1] },
      { from: ends[0], to: ends[1], relationshipTypes: [first, 'not-one-of-them'] },
    ],
  };
}
