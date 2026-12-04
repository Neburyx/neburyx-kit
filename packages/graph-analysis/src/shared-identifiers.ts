import type { ElementRef, Finding, JsonObject, JsonValue } from '@neburyx-kit/contracts';
import type { AlgorithmContext, AlgorithmOutput, AnalysisInput, CooperativeAlgorithm, PreparedEdge, PreparedNode, PresentValue } from './algorithm.ts';
import { canonicalJson } from './canonical.ts';

const BATCH = 64;

interface Link {
  readonly edge: PreparedEdge;
  readonly position: number;
}

interface Holder {
  readonly links: Link[];
  readonly actors: Set<string>;
}

interface Roles {
  readonly actorRole: string;
  readonly identifierRole: string;
  readonly valueKey: string | undefined;
}

interface Run {
  readonly context: AlgorithmContext;
  readonly findings: Finding[];
  stopped: boolean;
}

const unknown = { quality: 'unknown', scope: 'input' } as const;

function readRoles(settings: JsonObject): Roles {
  const text = (value: JsonValue | undefined): string => (typeof value === 'string' ? value : '');
  const key = settings['valueKey'];
  return { actorRole: text(settings['actorRole']), identifierRole: text(settings['identifierRole']), valueKey: typeof key === 'string' ? key : undefined };
}

async function spend(run: Run): Promise<boolean> {
  await run.context.checkpoint();
  if (!run.context.step()) run.stopped = true;
  return !run.stopped;
}

function stopped(run: Run): AlgorithmOutput {
  const notDone = [{ code: 'limit-steps', count: unknown }] as const;
  return run.findings.length === 0 ? { findings: [], notDone, usable: false } : { findings: run.findings, notDone };
}

interface Held {
  readonly positions: Map<string, number>;
  readonly nodes: Map<string, PreparedNode>;
  readonly identifiers: PreparedNode[];
}

async function indexNodes(input: AnalysisInput, roles: Roles, run: Run): Promise<Held> {
  const held: Held = { positions: new Map(), nodes: new Map(), identifiers: [] };
  for (const [position, node] of input.nodes.entries()) {
    if (position % BATCH === 0) await run.context.checkpoint();
    held.positions.set(node.id, position);
    held.nodes.set(node.id, node);
    if (node.role === roles.identifierRole) held.identifiers.push(node);
  }
  return held;
}

function holderOf(holders: Map<string, Holder>, id: string): Holder {
  const held = holders.get(id);
  if (held !== undefined) return held;
  const created: Holder = { links: [], actors: new Set() };
  holders.set(id, created);
  return created;
}

async function indexEdges(input: AnalysisInput, nodes: ReadonlyMap<string, PreparedNode>, roles: Roles, run: Run): Promise<Map<string, Holder> | undefined> {
  const holders = new Map<string, Holder>();
  for (const [position, edge] of input.edges.entries()) {
    if (!(await spend(run))) return undefined;
    const from = canonicalJson(edge.from);
    const to = canonicalJson(edge.to);
    if (from === to) continue;
    const fromRole = nodes.get(from)?.role;
    const toRole = nodes.get(to)?.role;
    const link: Link = { edge, position };
    for (const [identifier, actor, identifierRole, actorRole] of [[from, to, fromRole, toRole], [to, from, toRole, fromRole]] as const) {
      if (identifierRole !== roles.identifierRole || actorRole !== roles.actorRole) continue;
      const held = holderOf(holders, identifier);
      held.links.push(link);
      held.actors.add(actor);
    }
  }
  return holders;
}

async function listed(ids: Iterable<string>, positions: ReadonlyMap<string, number>, nodes: ReadonlyMap<string, PreparedNode>, run: Run): Promise<ElementRef[]> {
  const ordered = [...ids].sort((left, right) => (positions.get(left) ?? 0) - (positions.get(right) ?? 0));
  const refs: ElementRef[] = [];
  for (const [index, id] of ordered.entries()) {
    if (index % BATCH === 0) await run.context.checkpoint();
    const node = nodes.get(id);
    if (node !== undefined) refs.push(node.ref);
  }
  return refs;
}

async function cited(links: Link[], run: Run): Promise<Finding['evidence']> {
  const evidence: Finding['evidence'] = [];
  for (const [index, link] of links.entries()) {
    if (index % BATCH === 0) await run.context.checkpoint();
    evidence.push(link.edge.ref);
  }
  return evidence;
}

async function buildFinding(basis: 'node' | 'value', identifiers: readonly string[], holders: ReadonlyMap<string, Holder>, text: string | undefined, positions: ReadonlyMap<string, number>, nodes: ReadonlyMap<string, PreparedNode>, run: Run): Promise<Finding> {
  const actors = new Set<string>();
  const links: Link[] = [];
  const taken = new Set<number>();
  let gathered = 0;
  for (const id of identifiers) {
    const held = holders.get(id);
    for (const actor of held?.actors ?? []) {
      gathered += 1;
      if (gathered % BATCH === 0) await run.context.checkpoint();
      actors.add(actor);
    }
    for (const link of held?.links ?? []) {
      gathered += 1;
      if (gathered % BATCH === 0) await run.context.checkpoint();
      // with equal roles one edge can join two identifier nodes of the same group, and it is cited once
      if (taken.has(link.position)) continue;
      taken.add(link.position);
      links.push(link);
    }
  }
  await run.context.checkpoint();
  if (identifiers.length > 1) links.sort((left, right) => left.position - right.position);
  const identifierRefs = await listed(identifiers, positions, nodes, run);
  const actorRefs = await listed(actors, positions, nodes, run);
  const evidence = await cited(links, run);
  const payload: JsonObject = { basis, identifiers: identifierRefs, actors: actorRefs, ...(text === undefined ? {} : { value: text }) };
  const counts = [
    { name: 'actors', count: { quality: 'exact', value: actors.size, scope: 'input' } },
    { name: 'identifiers', count: { quality: 'exact', value: identifierRefs.length, scope: 'input' } },
  ] as const;
  return { payload, evidence, counts: [...counts] };
}

interface Valued {
  readonly id: string;
  readonly value: PresentValue;
}

async function readValues(identifiers: readonly PreparedNode[], key: string, run: Run): Promise<Valued[] | undefined> {
  const valued: Valued[] = [];
  for (const node of identifiers) {
    if (!(await spend(run))) return undefined;
    const value = run.context.read.value(node, key);
    if (value !== undefined) valued.push({ id: node.id, value });
  }
  return valued;
}

async function emitNodeGroups(identifiers: readonly PreparedNode[], holders: ReadonlyMap<string, Holder>, positions: ReadonlyMap<string, number>, nodes: ReadonlyMap<string, PreparedNode>, run: Run): Promise<boolean> {
  for (const node of identifiers) {
    if (!(await spend(run))) return false;
    const held = holders.get(node.id);
    if (held === undefined || held.actors.size < 2) continue;
    if (!(await spend(run))) return false;
    run.findings.push(await buildFinding('node', [node.id], holders, undefined, positions, nodes, run));
  }
  return true;
}

async function valueGroups(valued: readonly Valued[], holders: ReadonlyMap<string, Holder>, run: Run): Promise<{ text: string; dataClass: string; ids: string[] }[]> {
  const byValue = new Map<string, { text: string; dataClass: string; ids: string[] }>();
  for (const [index, { id, value }] of valued.entries()) {
    if (index % BATCH === 0) await run.context.checkpoint();
    if ((holders.get(id)?.actors.size ?? 0) === 0) continue;
    const key = canonicalJson([value.dataClass, value.text]);
    const group = byValue.get(key);
    if (group === undefined) byValue.set(key, { text: value.text, dataClass: value.dataClass, ids: [id] });
    else group.ids.push(id);
  }
  const kept: { text: string; dataClass: string; ids: string[] }[] = [];
  let seen = 0;
  for (const group of byValue.values()) {
    const actors = new Set<string>();
    for (const id of group.ids) {
      for (const actor of holders.get(id)?.actors ?? []) {
        seen += 1;
        if (seen % BATCH === 0) await run.context.checkpoint();
        actors.add(actor);
      }
    }
    if (group.ids.length >= 2 && actors.size >= 2) kept.push(group);
  }
  return kept;
}

async function emitValueGroups(valued: readonly Valued[], holders: ReadonlyMap<string, Holder>, positions: ReadonlyMap<string, number>, nodes: ReadonlyMap<string, PreparedNode>, run: Run): Promise<boolean> {
  const groups = await valueGroups(valued, holders, run);
  await run.context.checkpoint();
  // the sort is over at most `maxElements` groups, a limit the runner enforces before the algorithm starts; each group's first identifier is its lowest position because identifiers were read in order
  const first = (ids: readonly string[]): number => positions.get(ids[0] ?? '') ?? 0;
  groups.sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : left.dataClass < right.dataClass ? -1 : left.dataClass > right.dataClass ? 1 : first(left.ids) - first(right.ids)));
  for (const group of groups) {
    if (!(await spend(run))) return false;
    run.findings.push(await buildFinding('value', group.ids, holders, group.text, positions, nodes, run));
  }
  return true;
}

/** The actors that share an identifier node, or an identifier value, each group citing its edges; a masked or unavailable value, or a text cut to a limit, is never grouped. */
export const sharedIdentifiers: CooperativeAlgorithm = {
  kind: 'cooperative',
  name: 'shared_identifiers',
  version: '1.0.0',
  settingsSchema: {
    type: 'object',
    properties: { actorRole: { type: 'string', minLength: 1 }, identifierRole: { type: 'string', minLength: 1 }, valueKey: { type: 'string', minLength: 1 } },
    required: ['actorRole', 'identifierRole'],
    additionalProperties: false,
  },
  run: async (input, settings, context) => {
    const roles = readRoles(settings);
    const run: Run = { context, findings: [], stopped: false };
    const { positions, nodes, identifiers } = await indexNodes(input, roles, run);
    const holders = await indexEdges(input, nodes, roles, run);
    if (holders === undefined) return stopped(run);
    const valued = roles.valueKey === undefined ? [] : await readValues(identifiers, roles.valueKey, run);
    if (valued === undefined) return stopped(run);
    if (!(await emitNodeGroups(identifiers, holders, positions, nodes, run))) return stopped(run);
    if (roles.valueKey !== undefined && !(await emitValueGroups(valued, holders, positions, nodes, run))) return stopped(run);
    await context.checkpoint();
    return { findings: run.findings };
  },
};
