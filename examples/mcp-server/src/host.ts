import { CENTRALITY_ALGORITHMS, createAlgorithmRegistry, createAnalysisRunner, fanInOutWindowed, findCycles, louvainCommunities, rapidMovement, sharedIdentifiers, type AnalysisRunner, type LimitSettings } from '@neburyx-kit/graph-analysis';
import { SEARCH_ENTITIES, SEARCH_ENTITIES_OPERATION, createFindCyclesTool, createFlowSummaryTool, createRankAndGroupTool, createReadDispatch, createSearchEntitiesSpec, createSharedIdentifiersTool, createToolSet, createTurnBudget, type ToolImplementation } from '@neburyx-kit/agent-kit';
import { createMemoryReader } from '@neburyx-kit/agent-kit/testing';
import { parseToolDescriptor, type Projection, type Reader, type ToolDescriptor } from '@neburyx-kit/contracts';
import { SEARCHABLE, buildProjection, findThings, pageCoverage } from './fixture.ts';
import { createMcpServer } from './server.ts';

/** The figures the dispatch and the search tool are given together. */
export const PAGE_SIZE = 5;
export const MAX_PAGES = 5;

export const ROLES = { actorRole: 'actor', identifierRole: 'identifier', valueKey: 'value' } as const;

export interface HostOptions {
  /** The reader the registered read goes through; by default the in-memory reader over the fixture source. */
  readonly reader?: Reader;
  readonly projection?: Projection;
  readonly runnerLimits?: LimitSettings;
  /** Limits for each `shared_identifiers` run, as the tool takes them. */
  readonly sharedLimits?: Readonly<Record<string, number>>;
}

/** The in-memory reader over the fixture source: the host's gate, serving the one registered operation. */
export const fixtureReader = () =>
  createMemoryReader({
    [SEARCH_ENTITIES]: (parameters) => ({ pages: [{ elements: findThings(String(parameters['property']), String(parameters['value'])), coverage: pageCoverage() }] }),
  });

/** The registry and runner the analysis tools share: the example's own, with the runner's shipped defaults unless the host sets limits. */
export const createRunner = (limits?: LimitSettings): AnalysisRunner =>
  createAnalysisRunner({ registry: createAlgorithmRegistry([sharedIdentifiers, findCycles, fanInOutWindowed, rapidMovement, louvainCommunities, ...CENTRALITY_ALGORITHMS]), ...(limits === undefined ? {} : { limits }) });

/**
 * The tool set of the example and the descriptors to list: one registered read tool over an in-memory reader and four analysis tools over a projection held in memory. The projection function and the
 * runner are counted, so a test can show that a refused call never reached them.
 */
export function createHost(options: HostOptions = {}) {
  const reader = options.reader ?? fixtureReader();
  const projection = options.projection ?? buildProjection();
  const inner = createRunner(options.runnerLimits);
  const counts = { projection: 0, runner: 0 };
  const runner: AnalysisRunner = {
    ...inner,
    run: (request) => {
      counts.runner += 1;
      return inner.run(request);
    },
  };
  const signal = new AbortController().signal;
  let coverageKeys = 0;

  const dispatch = createReadDispatch({
    operations: [SEARCH_ENTITIES_OPERATION],
    reader,
    budget: createTurnBudget({}),
    signal,
    bindings: { [SEARCH_ENTITIES]: { operation: SEARCH_ENTITIES } },
    pageSize: PAGE_SIZE,
    maxPages: MAX_PAGES,
  });
  const project = (): Projection => {
    counts.projection += 1;
    return projection;
  };

  const tools: (ToolImplementation | undefined)[] = [
    dispatch.tool(createSearchEntitiesSpec({ searchable: SEARCHABLE, recordCoverage: () => `c${(coverageKeys += 1)}`, pageSize: PAGE_SIZE, maxPages: MAX_PAGES })),
    createSharedIdentifiersTool({ runner, project: () => Promise.resolve({ ok: true, projection: project() }), roles: ROLES, ...(options.sharedLimits === undefined ? {} : { limits: options.sharedLimits }), ...(options.runnerLimits === undefined ? {} : { runnerLimits: options.runnerLimits }), signal }),
    createFindCyclesTool({ runner, projection: project, signal }),
    createFlowSummaryTool({ runner, projection: project, signal }),
    createRankAndGroupTool({ runner, projection: project, signal }),
  ];

  const toolSet = createToolSet();
  const descriptors: ToolDescriptor[] = [];
  const implementations: ToolImplementation[] = [];
  for (const tool of tools) {
    if (tool === undefined) throw new Error('A tool of the example has no operation to serve it');
    const added = toolSet.addStarter(tool);
    if (!added.ok) throw new Error(`A tool of the example was refused: ${added.issues.map((issue) => issue.code).join(', ')}`);
    const parsed = parseToolDescriptor(tool.descriptor);
    if (!parsed.ok) throw new Error('A tool of the example has a descriptor that fails the contract');
    descriptors.push(parsed.value);
    implementations.push(tool);
  }
  const server = createMcpServer({ toolSet, descriptors });
  return { reader, runner, toolSet, descriptors, implementations, server, counts };
}

export type Host = ReturnType<typeof createHost>;
