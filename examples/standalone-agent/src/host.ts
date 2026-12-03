import { GET_ELEMENTS, GET_ELEMENTS_OPERATION, SEARCH_ENTITIES, SEARCH_ENTITIES_OPERATION, createGetElementsSpec, createReadDispatch, createSearchEntitiesSpec, createToolSet, createTurnBudget, type Budget, type ToolDispatch } from '@neburyx-kit/agent-kit';
import { createMemoryReader } from '@neburyx-kit/agent-kit/testing';
import { parseToolDescriptor, type AuditSink, type OperationDescriptor, type Reader, type ToolResult } from '@neburyx-kit/contracts';
import { ANSWER_TOOL, createAnswer, answerOffer } from './answer.ts';
import { createAuditTrail, createMemorySink } from './audit.ts';
import { createEvidence } from './evidence.ts';
import { SEARCHABLE, edgeCoverage, findThings, pageCoverage, relationshipsOf, thingsByRef } from './fixture.ts';
import { LIST_RELATIONSHIPS, LIST_RELATIONSHIPS_OPERATION, createListRelationshipsSpec } from './operations.ts';

/** The figures the dispatch and the search tool are given together: their product may not pass the search tool's cap. */
export const PAGE_SIZE = 5;
export const MAX_PAGES = 5;
export const NOT_PERMITTED_CODE = 'not-permitted';

/** Who the turn runs for: the tools the actor may use. */
export interface Actor {
  readonly id: string;
  readonly permitted: readonly string[];
}

export interface HostOptions {
  readonly budget?: Budget;
  readonly signal?: AbortSignal;
  /** The reader the host's reads go through; by default the in-memory reader over the fixture source. */
  readonly reader?: Reader;
  /** The operations the host registers; by default every operation of the example. */
  readonly operations?: readonly OperationDescriptor[];
  readonly actor?: Actor;
  readonly sink?: AuditSink;
}

const asRecord = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {});
const listOf = (value: unknown): readonly { readonly stableId: string }[] => (Array.isArray(value) ? value.flatMap((item) => { const entry = asRecord(item); return typeof entry['stableId'] === 'string' ? [{ stableId: entry['stableId'] }] : []; }) : []);

/** The in-memory reader over the fixture source: the host's gate, serving the operations the example registers. */
export const fixtureReader = () =>
  createMemoryReader({
    [SEARCH_ENTITIES]: (parameters) => ({ pages: [{ elements: findThings(String(parameters['property']), String(parameters['value'])), coverage: pageCoverage() }] }),
    [GET_ELEMENTS]: (parameters) => {
      const wanted = listOf(parameters['relationships']);
      const edges = relationshipsOf('item-1').filter((edge) => wanted.some((ref) => ref.stableId === ('stableId' in edge.ref ? edge.ref.stableId : '')));
      return { pages: [{ elements: [...thingsByRef(listOf(parameters['entities'])), ...edges], coverage: edgeCoverage(edges.length) }] };
    },
    [LIST_RELATIONSHIPS]: (parameters) => {
      const edges = relationshipsOf(String(asRecord(parameters['entity'])['stableId']));
      return { pages: [{ elements: edges, coverage: edgeCoverage(edges.length) }] };
    },
  });

/** One host for one turn: the registered operations, the audited reader, the typed dispatch, the tool set, the evidence and the checked answer. */
export function createHost(options: HostOptions = {}) {
  const evidence = createEvidence();
  const inner = options.reader ?? fixtureReader();
  const budget = options.budget ?? createTurnBudget({});
  const signal = options.signal ?? new AbortController().signal;
  const actor: Actor = options.actor ?? { id: 'actor-1', permitted: [SEARCH_ENTITIES, GET_ELEMENTS, LIST_RELATIONSHIPS] };
  const sink = options.sink ?? createMemorySink();
  const trail = createAuditTrail({ sink, actorId: actor.id, traceId: 'trace-1', signal });
  /** What the host did, in order: the permission check, the read and the dispatch. */
  const trace: string[] = [];

  const reader: Reader = {
    read: async (request, readSignal) => {
      trace.push('read');
      const result = await inner.read(request, readSignal);
      await trail.operationCall(request.operation, request.version ?? '0.0.0', result);
      return result;
    },
  };
  const operations = options.operations ?? [SEARCH_ENTITIES_OPERATION, GET_ELEMENTS_OPERATION, LIST_RELATIONSHIPS_OPERATION];
  const dispatch = createReadDispatch({
    operations,
    reader,
    budget,
    signal,
    bindings: { [SEARCH_ENTITIES]: { operation: SEARCH_ENTITIES }, [GET_ELEMENTS]: { operation: GET_ELEMENTS }, [LIST_RELATIONSHIPS]: { operation: LIST_RELATIONSHIPS } },
    pageSize: PAGE_SIZE,
    maxPages: MAX_PAGES,
  });

  let last: ToolResult | undefined;
  const tools = createToolSet({
    render: (result) => {
      last = result;
      return evidence.render(result);
    },
  });
  const versions = new Map<string, string>();
  const add = (tool: ReturnType<typeof dispatch.tool>, origin: 'starter' | 'host'): void => {
    if (tool === undefined) return;
    const parsed = parseToolDescriptor(tool.descriptor);
    if (parsed.ok) versions.set(parsed.value.name, parsed.value.version);
    const added = origin === 'starter' ? tools.addStarter(tool) : tools.addHost(tool);
    if (!added.ok) throw new Error(`The ${origin} tool was refused: ${added.issues.map((issue) => issue.code).join(', ')}`);
  };
  add(dispatch.tool(createSearchEntitiesSpec({ searchable: SEARCHABLE, recordCoverage: evidence.recordCoverage, pageSize: PAGE_SIZE, maxPages: MAX_PAGES })), 'starter');
  add(dispatch.tool(createGetElementsSpec({ record: evidence.recordRead })), 'starter');
  add(dispatch.tool(createListRelationshipsSpec({ recordCoverage: evidence.recordCoverage })), 'host');

  const answer = createAnswer(evidence);

  /** The host's dispatch: the permission check first, then the tool set, then the audit event for the result. */
  const run: ToolDispatch = async (request, control) => {
    if (request.name === ANSWER_TOOL) return answer.handle(request, control);
    const version = versions.get(request.name) ?? '0.0.0';
    trace.push('permission');
    if (!actor.permitted.includes(request.name)) {
      const denied = { status: 'denied' as const, code: NOT_PERMITTED_CODE };
      await trail.toolCall(request.name, version, denied);
      return JSON.stringify({ status: 'refused', code: NOT_PERMITTED_CODE });
    }
    trace.push('dispatch');
    last = undefined;
    const text = await tools.dispatch(request, control);
    await trail.toolCall(request.name, version, last ?? { status: 'refused', code: 'unknown-tool' });
    return text;
  };

  return { reader: inner, dispatch, tools, evidence, answer, offers: () => [...tools.offers(), answerOffer], run, budget, sink, trace };
}

export type Host = ReturnType<typeof createHost>;
