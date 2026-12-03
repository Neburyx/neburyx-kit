import { checkToolResult, compileEmbeddedSchema, createOperationRegistry, parseToolDescriptor } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_NODES, MAX_VALUE_LENGTH, SEARCH_ENTITIES, SEARCH_ENTITIES_OPERATION, SearchConfigError, createReadDispatch, createSearchEntitiesSpec, createTurnBudget, searchEntitiesDescriptor, type SearchEntitiesOptions } from './index.ts';
import { firstOpenNode } from './open-parameters.ts';
import { searchEntitiesContractCases, toolContractFailures } from './testing/index.ts';
import { nodeOf, pageOf } from '../test-support/element-fixtures.ts';
import { SEARCHABLE, coverageStore, memoryFor, searchSetup } from '../test-support/search-fixtures.ts';
import { controlOf } from '../test-support/loop-fixtures.ts';
import { scriptedReader } from '../test-support/read-fixtures.ts';

const list = [...SEARCHABLE];
const descriptor = searchEntitiesDescriptor(list);
const spec = () => createSearchEntitiesSpec({ searchable: list, recordCoverage: coverageStore().recordCoverage, pageSize: 5, maxPages: 5 });
const registry = () => createOperationRegistry([SEARCH_ENTITIES_OPERATION]);
const operationParameters = (args: Readonly<Record<string, unknown>>) => Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'continuation'));
const astral = (count: number) => '\u{1F600}'.repeat(count);

describe('the search_entities descriptor', () => {
  it('is a valid read tool descriptor, closed at every depth, with the property as an enum of the list', () => {
    const parsed = parseToolDescriptor(descriptor);
    expect(parsed.ok && parsed.value).toMatchObject({ name: SEARCH_ENTITIES, version: '1.0.0', kind: 'read', costClass: 'low' });
    expect(firstOpenNode(descriptor.inputSchema)).toBeUndefined();
    expect(descriptor.inputSchema['additionalProperties']).toBe(false);
    expect(descriptor.inputSchema['properties']).toMatchObject({ property: { enum: list } });
  });

  it('refuses a result whose output holds nodes as a string', () => {
    const result = { status: 'ok' as const, output: { nodes: 'text' }, citations: [{ kind: 'coverage' as const, key: 'c1' }] };
    expect(checkToolResult(descriptor, result)).toContainEqual(expect.objectContaining({ code: 'output-schema-mismatch' }));
  });

  it('matches the property names of the Zod schema', () => {
    const properties = z.toJSONSchema(spec().schema, { io: 'input' })['properties'];
    if (typeof properties !== 'object' || properties === null) throw new Error('the schema has no properties');
    expect(Object.keys(properties).sort()).toEqual(['continuation', 'property', 'value']);
  });
});

describe('the operation', () => {
  it('is closed, named for the tool and accepted by a dispatch whose tool is bound to it', () => {
    expect(SEARCH_ENTITIES_OPERATION).toMatchObject({ name: SEARCH_ENTITIES, version: '1.0.0' });
    expect(firstOpenNode(SEARCH_ENTITIES_OPERATION.parameters)).toBeUndefined();
    const dispatchOf = (bindings: Record<string, { operation: string }>) => createReadDispatch({ operations: [SEARCH_ENTITIES_OPERATION], reader: scriptedReader([]), budget: createTurnBudget({}), signal: new AbortController().signal, bindings });
    expect(dispatchOf({ [SEARCH_ENTITIES]: { operation: SEARCH_ENTITIES } }).tool(spec())).toBeDefined();
    expect(dispatchOf({}).tool(spec())).toBeUndefined();
    expect(dispatchOf({ [SEARCH_ENTITIES]: { operation: 'unregistered' } }).tool(spec())).toBeUndefined();
  });

  it.each([
    ['a missing property', { value: 'a' }],
    ['a missing value', { property: 'alpha' }],
    ['an empty value', { property: 'alpha', value: '' }],
    ['a value over the bound', { property: 'alpha', value: 'x'.repeat(MAX_VALUE_LENGTH + 1) }],
    ['an extra field', { property: 'alpha', value: 'a', query: 'free text' }],
    ['a continuation field', { property: 'alpha', value: 'a', continuation: 'next' }],
  ])('refuses parameters with %s before any read', (_name, parameters) => {
    expect(registry().check({ operation: SEARCH_ENTITIES, version: '1.0.0', parameters })).toMatchObject({ ok: false, code: 'invalid-parameters' });
  });
});

describe('the configuration', () => {
  const base = { searchable: list, recordCoverage: coverageStore().recordCoverage, pageSize: 5, maxPages: 5 };

  it.each([
    ['an empty list', { searchable: [] }],
    ['an empty name', { searchable: ['alpha', ''] }],
    ['a repeated name', { searchable: ['alpha', 'alpha'] }],
    ['a page size of 0', { pageSize: 0 }],
    ['a fractional page size', { pageSize: 1.5 }],
    ['a page limit of 0', { maxPages: 0 }],
    ['a missing page limit', { maxPages: undefined }],
    ['a fractional page limit', { maxPages: 1.5 }],
    ['a missing page size', { pageSize: undefined }],
    ['a page size and limit above the cap', { pageSize: 10, maxPages: 3 }],
  ])('throws SearchConfigError for %s and builds no spec', (_name, change) => {
    // a host may pass a missing setting from untyped data, which the types do not allow
    const options: unknown = { ...base, ...change };
    expect(() => createSearchEntitiesSpec(options as SearchEntitiesOptions)).toThrow(SearchConfigError);
  });

  it('builds at exactly the cap', () => {
    expect(() => createSearchEntitiesSpec({ ...base, pageSize: 5, maxPages: MAX_NODES / 5 })).not.toThrow();
  });

  it.each([[[]], [['alpha', '']], [['alpha', 'alpha']]])('makes the descriptor builder and the contract cases throw the same error for %j', (bad) => {
    expect(() => searchEntitiesDescriptor(bad)).toThrow(SearchConfigError);
    expect(() => searchEntitiesContractCases(bad)).toThrow(SearchConfigError);
  });
});

describe('the arguments in the descriptor schema, the Zod schema and the operation', () => {
  const accepted = [
    { property: 'alpha', value: 'a' },
    { property: 'beta', value: 'a', continuation: 'next' },
    { property: 'alpha', value: 'x'.repeat(MAX_VALUE_LENGTH) },
    { property: 'alpha', value: astral(MAX_VALUE_LENGTH) },
    { property: 'alpha', value: "x' OR 1=1" },
  ];
  const refused = [
    {},
    { value: 'a' },
    { property: 'alpha' },
    { property: 'gamma', value: 'a' },
    { property: 'alpha', value: '' },
    { property: 'alpha', value: 'x'.repeat(MAX_VALUE_LENGTH + 1) },
    { property: 'alpha', value: astral(MAX_VALUE_LENGTH + 1) },
    { property: 'alpha', value: 'a', query: 'free text' },
    { property: 'alpha', value: 'a', operation: 'other' },
    { property: 1, value: 'a' },
  ];
  const compiled = compileEmbeddedSchema(descriptor.inputSchema);

  it.each(accepted.map((args) => [JSON.stringify(args).slice(0, 60), args] as const))('accepts %s everywhere', (_name, args) => {
    expect(compiled.ok && compiled.compiled.check(args)).toBe(true);
    expect(spec().schema.safeParse(args).success).toBe(true);
    expect(registry().check({ operation: SEARCH_ENTITIES, version: '1.0.0', parameters: operationParameters(args) }).ok).toBe(true);
  });

  it.each(refused.map((args) => [JSON.stringify(args).slice(0, 60), args] as const))('refuses %s in the descriptor schema and the Zod schema', (_name, args) => {
    expect(compiled.ok && compiled.compiled.check(args)).toBe(false);
    expect(spec().schema.safeParse(args).success).toBe(false);
  });

  it('refuses the same over-long astral value in the operation', () => {
    expect(registry().check({ operation: SEARCH_ENTITIES, version: '1.0.0', parameters: { property: 'alpha', value: astral(MAX_VALUE_LENGTH + 1) } })).toMatchObject({ ok: false });
  });

  it('gives only the property and the value as parameters', () => {
    expect(spec().toParameters({ property: 'alpha', value: 'a', continuation: 'next' })).toEqual({ property: 'alpha', value: 'a' });
    const { toContinuation } = spec();
    expect(toContinuation).toBeDefined();
    expect(toContinuation?.({ property: 'alpha', value: 'a', continuation: 'next' })).toBe('next');
    expect(toContinuation?.({ property: 'alpha', value: 'a' })).toBeUndefined();
  });
});

describe('the contract cases of the tool', () => {
  const toolOver = () => searchSetup({ reader: memoryFor(() => ({ pages: [pageOf([nodeOf('a')])] })) }).tool;
  const cases = searchEntitiesContractCases(list);

  it('are passed by the tool built from the spec over the memory reader', async () => {
    expect(await toolContractFailures(toolOver(), cases)).toEqual([]);
  });

  it('give an ok result with the node, valid against the descriptor, for a valid case', async () => {
    const tool = toolOver();
    const result = await tool.run(tool.schema.parse(cases.valid[0]), controlOf());
    expect(result).toMatchObject({ status: 'ok', output: { nodes: [nodeOf('a')] } });
    expect(checkToolResult(descriptor, result)).toEqual([]);
  });

  it('list a lower version as descriptor-changed with version-lowered', async () => {
    expect(await toolContractFailures({ ...toolOver(), descriptor: { ...descriptor, version: '0.9.0' } }, cases)).toContainEqual({ code: 'descriptor-changed', detail: 'version-lowered' });
  });

  it('list an open input schema as registration-refused with open-input', async () => {
    const { additionalProperties: _closed, ...open } = descriptor.inputSchema;
    expect(await toolContractFailures({ ...toolOver(), descriptor: { ...descriptor, inputSchema: open } }, cases)).toContainEqual({ code: 'registration-refused', detail: 'open-input' });
  });

  it('list a replacement built from a different list as descriptor-changed', async () => {
    const other = { ...toolOver(), descriptor: searchEntitiesDescriptor(['alpha', 'beta', 'gamma']) };
    const failures = await toolContractFailures(other, cases);
    expect(failures).toContainEqual({ code: 'descriptor-changed', detail: 'schema-changed' });
    expect(failures).toContainEqual({ code: 'descriptor-changed', detail: 'major-required' });
  });

  const listed = z.string().refine((name) => list.some((listedName) => listedName === name));
  const bounded = z.string().min(1).refine((value) => [...value].length <= MAX_VALUE_LENGTH);
  const next = z.string().min(1).optional();
  it.each([
    ['a property outside the list', z.strictObject({ property: z.string(), value: bounded, continuation: next }), [3]],
    ['an empty value', z.strictObject({ property: listed, value: z.string().refine((value) => [...value].length <= MAX_VALUE_LENGTH), continuation: next }), [4]],
    ['a value over the bound', z.strictObject({ property: listed, value: z.string().min(1), continuation: next }), [5, 6]],
  ])('list the invalid arguments a replacement that accepts %s lets reach run, by case index', async (_name, schema, indexes) => {
    const lax = { ...toolOver(), run: () => Promise.resolve({ status: 'failed' as const, code: 'not-run' }), schema };
    const reached = (await toolContractFailures(lax, cases)).filter((failure) => failure.code === 'invalid-input-reached-run').map((failure) => failure.detail);
    expect(reached).toEqual(indexes);
  });
});
