import { NAME_PATTERN, checkToolResult, parseToolDescriptor, parseToolResult, type ContractIssue, type ToolDescriptor, type ToolResult } from '@neburyx-kit/contracts';
import { z, type ZodObject, type ZodRawShape } from 'zod';
import { DUPLICATE_NAME_CODE } from './descriptor-registry.ts';
import type { AgentControl, ToolDispatch, ToolOffer, ToolRequest } from './offer.ts';
import { checkVersionChange, sameSchemas } from './version-change.ts';

export const UNKNOWN_TOOL_TEXT = 'This tool is not available now.';
export const OPEN_INPUT_CODE = 'open-input';
export const INPUT_MISMATCH_CODE = 'input-mismatch';
export const SCHEMA_CHANGED_CODE = 'schema-changed';
export const NOT_HELD_CODE = 'not-held';
export const DISPATCH_ID_INVALID_CODE = 'dispatch-id-invalid';
export const DISPATCH_ID_IN_USE_CODE = 'dispatch-id-in-use';
export const INVALID_ARGUMENTS_CODE = 'invalid-arguments';
export const INVALID_RESULT_CODE = 'invalid-result';
export const OUTPUT_MISMATCH_CODE = 'output-mismatch';
export const ALIAS_SUFFIX = '_starter';
export const MAX_ALIAS_NUMBER = 9;
const MAX_NAME_LENGTH = 64;
const NAME = new RegExp(NAME_PATTERN);

export type ToolRun = (args: Readonly<Record<string, unknown>>, control: AgentControl) => Promise<ToolResult>;
/** Runs in front of a tool: it gets the arguments, the control and the run it wraps, and may refuse, limit or log. */
export type ToolWrapper = (args: Readonly<Record<string, unknown>>, control: AgentControl, inner: ToolRun) => Promise<ToolResult>;

/** A tool: its descriptor (parsed on registration), what the model reads about it, the schema of its arguments and the code that runs it. */
export interface ToolImplementation {
  readonly descriptor: unknown;
  readonly description: string;
  readonly schema: ZodObject<ZodRawShape>;
  readonly run: ToolRun;
}

export type CollisionChoice = 'omit' | 'alias';
export interface AddOptions {
  /** The host's own dispatch ID; it may not look like a tool name. Without one the set assigns `tool-<n>`. */
  readonly dispatchId?: string;
}
export interface StarterOptions extends AddOptions {
  /** What happens when the starter tool's name is already the host's: leave it out (default) or offer it under an alias. */
  readonly onCollision?: CollisionChoice;
}

export interface ToolSetOptions {
  /** The text the model reads for a result. Default: the result as JSON. */
  readonly render?: (result: ToolResult) => string;
  /** Answers a request for a name the set does not offer: the host's own tools and intents. */
  readonly fallback?: ToolDispatch;
  /** Names the host already binds elsewhere; a starter tool never takes one. */
  readonly reserved?: readonly string[];
}

export type SetResult = { readonly ok: true } | { readonly ok: false; readonly issues: readonly ContractIssue[] };

export interface ToolEntry {
  readonly dispatchId: string;
  readonly origin: 'starter' | 'host';
  /** The descriptor name. */
  readonly name: string;
  /** The name the model sees, or `undefined` when the tool is left out. */
  readonly offeredName: string | undefined;
}

export interface ToolSet {
  addStarter(tool: ToolImplementation, options?: StarterOptions): SetResult;
  addHost(tool: ToolImplementation, options?: AddOptions): SetResult;
  /** Replaces the starter tool of this name; the replacement must keep the descriptor's contract. */
  replace(name: string, tool: ToolImplementation): SetResult;
  /** Puts a wrapper in front of the starter tool of this name; a later wrapper runs outside an earlier one. */
  wrap(name: string, wrapper: ToolWrapper): SetResult;
  drop(name: string): SetResult;
  /** The tools to offer the model, under their model-facing names, in the order they were added. */
  offers(): readonly ToolOffer[];
  entries(): readonly ToolEntry[];
  readonly dispatch: ToolDispatch;
}

interface Held {
  readonly dispatchId: string;
  readonly origin: 'starter' | 'host';
  readonly onCollision: CollisionChoice;
  readonly descriptor: ToolDescriptor;
  readonly implementation: ToolImplementation;
  readonly wrappers: readonly ToolWrapper[];
}

const refuse = (path: string, code: string): SetResult => ({ ok: false, issues: [{ path, code }] });

function propertyNames(schema: Readonly<Record<string, unknown>>): string[] {
  const properties = schema['properties'];
  return typeof properties === 'object' && properties !== null ? Object.keys(properties).sort() : [];
}

/** The reasons a tool's arguments are not a closed, typed object that its Zod schema and its descriptor agree on. */
export function inputIssues(descriptor: ToolDescriptor, schema: ZodObject<ZodRawShape>): ContractIssue[] {
  if (descriptor.inputSchema['additionalProperties'] !== false) return [{ path: 'inputSchema.additionalProperties', code: OPEN_INPUT_CODE }];
  let described: Record<string, unknown>;
  try {
    described = z.toJSONSchema(schema, { io: 'input' });
  } catch {
    // a schema with no JSON Schema form cannot be compared with the descriptor, so it is refused
    return [{ path: 'schema', code: INPUT_MISMATCH_CODE }];
  }
  const same = described['additionalProperties'] === false && propertyNames(described).join() === propertyNames(descriptor.inputSchema).join();
  return same ? [] : [{ path: 'schema', code: INPUT_MISMATCH_CODE }];
}

/** The reasons `next` may not replace `previous` and keep its contract: the version rule, and the input and output schemas staying as they are. */
export function replacementIssues(previous: ToolDescriptor, next: ToolDescriptor): ContractIssue[] {
  return [...(sameSchemas(previous, next) ? [] : [{ path: 'schema', code: SCHEMA_CHANGED_CODE }]), ...checkVersionChange(previous, next)];
}

function acceptable(tool: ToolImplementation): { readonly ok: true; readonly descriptor: ToolDescriptor } | { readonly ok: false; readonly issues: readonly ContractIssue[] } {
  const parsed = parseToolDescriptor(tool.descriptor);
  if (!parsed.ok) return parsed;
  const issues = inputIssues(parsed.value, tool.schema);
  return issues.length === 0 ? { ok: true, descriptor: parsed.value } : { ok: false, issues };
}

/** An empty set of tools. It opens no connection; the host owns what each tool does and which names it already binds. */
export function createToolSet(options: ToolSetOptions = {}): ToolSet {
  const render = options.render ?? ((result: ToolResult): string => JSON.stringify(result));
  const reserved = new Set(options.reserved ?? []);
  const held: Held[] = [];
  const usedIds = new Set<string>();
  let counter = 0;

  const nextId = (): string => {
    do counter += 1;
    while (usedIds.has(`tool-${counter}`));
    return `tool-${counter}`;
  };

  function idFor(requested: string | undefined): { readonly id: string } | { readonly issues: readonly ContractIssue[] } {
    if (requested === undefined) return { id: nextId() };
    if (NAME.test(requested)) return { issues: [{ path: 'dispatchId', code: DISPATCH_ID_INVALID_CODE }] };
    if (usedIds.has(requested)) return { issues: [{ path: 'dispatchId', code: DISPATCH_ID_IN_USE_CODE }] };
    return { id: requested };
  }

  function add(origin: Held['origin'], tool: ToolImplementation, onCollision: CollisionChoice, requestedId: string | undefined): SetResult {
    const checked = acceptable(tool);
    if (!checked.ok) return checked;
    if (held.some((entry) => entry.origin === origin && entry.descriptor.name === checked.descriptor.name)) return refuse('name', DUPLICATE_NAME_CODE);
    const id = idFor(requestedId);
    if ('issues' in id) return { ok: false, issues: id.issues };
    usedIds.add(id.id);
    held.push({ dispatchId: id.id, origin, onCollision, descriptor: checked.descriptor, implementation: tool, wrappers: [] });
    return { ok: true };
  }

  /** The model-facing name of each held tool, or `undefined` when it is left out: the host's tools and reserved names are placed first, then the starter tools in the order they were added. */
  function names(): ReadonlyMap<Held, string | undefined> {
    const taken = new Set<string>([...reserved, ...held.map((entry) => entry.descriptor.name)]);
    const offered = new Map<Held, string | undefined>();
    const claimed = new Set<string>(reserved);
    for (const entry of held) if (entry.origin === 'host') {
      offered.set(entry, entry.descriptor.name);
      claimed.add(entry.descriptor.name);
    }
    for (const entry of held) {
      if (entry.origin === 'host') continue;
      const { name } = entry.descriptor;
      if (!claimed.has(name)) {
        offered.set(entry, name);
        claimed.add(name);
        continue;
      }
      const alias = entry.onCollision === 'alias' ? aliasFor(name, taken, claimed) : undefined;
      offered.set(entry, alias);
      if (alias !== undefined) claimed.add(alias);
    }
    return offered;
  }

  function aliasFor(name: string, taken: ReadonlySet<string>, claimed: ReadonlySet<string>): string | undefined {
    for (let number = 1; number <= MAX_ALIAS_NUMBER; number += 1) {
      const candidate = `${name}${ALIAS_SUFFIX}${number === 1 ? '' : `_${number}`}`;
      if (candidate.length <= MAX_NAME_LENGTH && NAME.test(candidate) && !taken.has(candidate) && !claimed.has(candidate)) return candidate;
    }
    return undefined;
  }

  const starterNamed = (name: string): Held | undefined => held.find((entry) => entry.origin === 'starter' && entry.descriptor.name === name);

  function runnerOf(entry: Held): ToolRun {
    return entry.wrappers.reduce<ToolRun>((inner, wrapper) => (args, control) => wrapper(args, control, inner), entry.implementation.run);
  }

  const failed = (code: string): string => render({ status: 'failed', code });

  async function runEntry(entry: Held, request: ToolRequest, control: AgentControl): Promise<string> {
    const args = entry.implementation.schema.safeParse(request.args);
    if (!args.success) return failed(INVALID_ARGUMENTS_CODE);
    const parsed = parseToolResult(await runnerOf(entry)(args.data, control));
    if (!parsed.ok) return failed(INVALID_RESULT_CODE);
    return checkToolResult(entry.descriptor, parsed.value).length === 0 ? render(parsed.value) : failed(OUTPUT_MISMATCH_CODE);
  }

  const dispatch: ToolDispatch = (request, control) => {
    for (const [entry, offered] of names()) if (offered === request.name) return runEntry(entry, request, control);
    return options.fallback === undefined ? Promise.resolve(UNKNOWN_TOOL_TEXT) : options.fallback(request, control);
  };

  return {
    addStarter: (tool, starter = {}) => add('starter', tool, starter.onCollision ?? 'omit', starter.dispatchId),
    addHost: (tool, host = {}) => add('host', tool, 'omit', host.dispatchId),
    replace(name, tool) {
      const current = starterNamed(name);
      if (current === undefined) return refuse('name', NOT_HELD_CODE);
      const checked = acceptable(tool);
      if (!checked.ok) return checked;
      const issues = replacementIssues(current.descriptor, checked.descriptor);
      if (issues.length > 0) return { ok: false, issues };
      held[held.indexOf(current)] = { ...current, descriptor: checked.descriptor, implementation: tool };
      return { ok: true };
    },
    wrap(name, wrapper) {
      const current = starterNamed(name);
      if (current === undefined) return refuse('name', NOT_HELD_CODE);
      held[held.indexOf(current)] = { ...current, wrappers: [...current.wrappers, wrapper] };
      return { ok: true };
    },
    drop(name) {
      const current = starterNamed(name);
      if (current === undefined) return refuse('name', NOT_HELD_CODE);
      held.splice(held.indexOf(current), 1);
      usedIds.delete(current.dispatchId);
      return { ok: true };
    },
    offers() {
      const offered = names();
      return held.flatMap((entry) => {
        const name = offered.get(entry);
        return name === undefined ? [] : [{ name, description: entry.implementation.description, schema: entry.implementation.schema }];
      });
    },
    entries() {
      const offered = names();
      return held.map((entry) => ({ dispatchId: entry.dispatchId, origin: entry.origin, name: entry.descriptor.name, offeredName: offered.get(entry) }));
    },
    dispatch,
  };
}
