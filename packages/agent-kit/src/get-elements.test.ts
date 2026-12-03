import { checkToolResult, compileEmbeddedSchema, createOperationRegistry, elementRefSchema, parseToolDescriptor } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GET_ELEMENTS, GET_ELEMENTS_DESCRIPTOR, GET_ELEMENTS_OPERATION, MAX_REFERENCES, createGetElementsSpec, createReadDispatch, createTurnBudget } from './index.ts';
import { firstOpenNode } from './open-parameters.ts';
import { getElementsContractCases, toolContractFailures } from './testing/index.ts';
import { aggregateRef, derivedRef, entityRef, evidenceSet, nodeOf, pageOf, readerFor, storedRef, viaRef } from '../test-support/element-fixtures.ts';
import { controlOf } from '../test-support/loop-fixtures.ts';
import { scriptedReader } from '../test-support/read-fixtures.ts';

const entities = (count: number) => Array.from({ length: count }, (_unused, index) => entityRef(`e${index}`));
const relationships = (count: number) => Array.from({ length: count }, (_unused, index) => storedRef(`r${index}`));
const spec = () => createGetElementsSpec({ record: evidenceSet().record });

interface Case {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

const accepted: readonly Case[] = [
  { name: 'one entity', args: { entities: [entityRef('a')] } },
  { name: 'one stored relationship', args: { relationships: [storedRef('r')] } },
  { name: 'entities and relationships', args: { entities: [entityRef('a')], relationships: [storedRef('r')] } },
  { name: 'every form of relationship', args: { relationships: [storedRef('r'), aggregateRef(), derivedRef(), viaRef()] } },
  { name: 'the most entities', args: { entities: entities(MAX_REFERENCES) } },
  { name: 'the most relationships', args: { relationships: relationships(MAX_REFERENCES) } },
  { name: 'a mixed call at the most', args: { entities: entities(10), relationships: relationships(MAX_REFERENCES - 10) } },
  { name: 'an empty array beside a filled one', args: { entities: [], relationships: relationships(1) } },
];

const refused: readonly Case[] = [
  { name: 'no field', args: {} },
  { name: 'an empty entities array alone', args: { entities: [] } },
  { name: 'both arrays empty', args: { entities: [], relationships: [] } },
  { name: 'one entity too many', args: { entities: entities(MAX_REFERENCES + 1) } },
  { name: 'one relationship too many', args: { relationships: relationships(MAX_REFERENCES + 1) } },
  { name: 'a mixed call one over, each array within the limit', args: { entities: entities(Math.ceil((MAX_REFERENCES + 1) / 2)), relationships: relationships(Math.floor((MAX_REFERENCES + 1) / 2)) } },
  { name: 'the most entities and one relationship', args: { entities: entities(MAX_REFERENCES), relationships: relationships(1) } },
  { name: 'repeats over the limit', args: { entities: Array.from({ length: MAX_REFERENCES + 1 }, () => entityRef('same')) } },
  { name: 'an extra field', args: { entities: [entityRef('a')], query: 'free text' } },
  { name: 'an operation field', args: { entities: [entityRef('a')], operation: 'other' } },
  { name: 'an entity without a stable ID', args: { entities: [{ sourceId: 'fixture', entityType: 'thing' }] } },
  { name: 'an entity with an empty stable ID', args: { entities: [{ ...entityRef('a'), stableId: '' }] } },
  { name: 'an entity with an extra field', args: { entities: [{ ...entityRef('a'), label: 'x' }] } },
  { name: 'a string where an entity is expected', args: { entities: ['a'] } },
  { name: 'an entities field that is not an array', args: { entities: entityRef('a') } },
  { name: 'a relationship of an unknown form', args: { relationships: [{ ...storedRef('r'), form: 'other' }] } },
  { name: 'a stored relationship missing a field', args: { relationships: [{ form: 'stored', sourceId: 'fixture', type: 'link', from: 'thing', to: 'thing' }] } },
  { name: 'a derived relationship with a supporting list', args: { relationships: [{ ...derivedRef(), supporting: [storedRef('r')] }] } },
  { name: 'an aggregate with an extra nested field', args: { relationships: [{ ...aggregateRef(), from: { ...entityRef('a'), label: 'x' } }] } },
];

const operationParameters = (args: Readonly<Record<string, unknown>>) => ({ entities: args['entities'] ?? [], relationships: args['relationships'] ?? [], ...Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'entities' && key !== 'relationships')) });

describe('the get_elements descriptor and operation', () => {
  it('is a valid read tool descriptor with a closed input schema', () => {
    const parsed = parseToolDescriptor(GET_ELEMENTS_DESCRIPTOR);
    expect(parsed.ok && parsed.value).toMatchObject({ name: GET_ELEMENTS, version: '1.0.0', kind: 'read', costClass: 'low' });
    expect(firstOpenNode(GET_ELEMENTS_DESCRIPTOR.inputSchema)).toBeUndefined();
    expect(GET_ELEMENTS_DESCRIPTOR.inputSchema['additionalProperties']).toBe(false);
  });

  it('is an operation of the same name and version whose parameters are closed at every depth', () => {
    expect(GET_ELEMENTS_OPERATION).toMatchObject({ name: GET_ELEMENTS, version: '1.0.0' });
    expect(firstOpenNode(GET_ELEMENTS_OPERATION.parameters)).toBeUndefined();
    expect(() => createOperationRegistry([GET_ELEMENTS_OPERATION])).not.toThrow();
  });

  it.each(accepted)('accepts $name in the descriptor schema, the Zod schema and the operation alike', ({ args }) => {
    const compiled = compileEmbeddedSchema(GET_ELEMENTS_DESCRIPTOR.inputSchema);
    expect(compiled.ok && compiled.compiled.check(args)).toBe(true);
    expect(spec().schema.safeParse(args).success).toBe(true);
    expect(createOperationRegistry([GET_ELEMENTS_OPERATION]).check({ operation: GET_ELEMENTS, version: '1.0.0', parameters: operationParameters(args) }).ok).toBe(true);
  });

  it.each(refused)('refuses $name in the descriptor schema, the Zod schema and the operation alike', ({ args }) => {
    const compiled = compileEmbeddedSchema(GET_ELEMENTS_DESCRIPTOR.inputSchema);
    expect(compiled.ok && compiled.compiled.check(args)).toBe(false);
    expect(spec().schema.safeParse(args).success).toBe(false);
    expect(createOperationRegistry([GET_ELEMENTS_OPERATION]).check({ operation: GET_ELEMENTS, version: '1.0.0', parameters: operationParameters(args) })).toMatchObject({ ok: false, code: 'invalid-parameters' });
  });

  it('refuses operation parameters that leave out an array', () => {
    const registry = createOperationRegistry([GET_ELEMENTS_OPERATION]);
    expect(registry.check({ operation: GET_ELEMENTS, version: '1.0.0', parameters: { entities: [entityRef('a')] } })).toMatchObject({ ok: false, code: 'invalid-parameters' });
    expect(registry.check({ operation: GET_ELEMENTS, version: '1.0.0', parameters: { relationships: [storedRef('r')] } })).toMatchObject({ ok: false, code: 'invalid-parameters' });
  });

  it('matches the property names of the Zod schema and the descriptor', () => {
    const properties = z.toJSONSchema(spec().schema, { io: 'input' })['properties'];
    if (typeof properties !== 'object' || properties === null) throw new Error('the schema has no properties');
    expect(Object.keys(properties).sort()).toEqual(['entities', 'relationships']);
  });

  it('refuses a result whose output holds edges as a string', () => {
    const result = { status: 'ok' as const, output: { nodes: [], edges: 'text' }, citations: [{ kind: 'read' as const, key: 's1' }] };
    expect(checkToolResult(GET_ELEMENTS_DESCRIPTOR, result)).toContainEqual(expect.objectContaining({ code: 'output-schema-mismatch' }));
  });
});

describe('the parameters of a call', () => {
  it('always gives both arrays, in the order given', () => {
    expect(spec().toParameters({ entities: [entityRef('a'), entityRef('b')] })).toEqual({ entities: [entityRef('a'), entityRef('b')], relationships: [] });
    expect(spec().toParameters({ relationships: [storedRef('r')] })).toEqual({ entities: [], relationships: [storedRef('r')] });
  });

  it('keeps the first of a repeated reference, whatever the order of its properties', () => {
    const reordered = { stableId: 'a', entityType: 'thing', sourceId: 'fixture' };
    expect(spec().toParameters({ entities: [entityRef('a'), entityRef('b'), reordered] })).toEqual({ entities: [entityRef('a'), entityRef('b')], relationships: [] });
    expect(spec().toParameters({ relationships: [aggregateRef(), storedRef('r'), aggregateRef()] })).toEqual({ entities: [], relationships: [aggregateRef(), storedRef('r')] });
  });

  it('counts the references before removing repeats, so a call over the limit is refused', () => {
    const repeats = { entities: Array.from({ length: MAX_REFERENCES + 1 }, () => entityRef('same')) };
    expect(spec().schema.safeParse(repeats).success).toBe(false);
  });
});

describe('a dispatch built with the operation', () => {
  const dispatchOf = (bindings: Record<string, { operation: string }>) =>
    createReadDispatch({ operations: [GET_ELEMENTS_OPERATION], reader: scriptedReader([]), budget: createTurnBudget({}), signal: new AbortController().signal, bindings });

  it('is accepted and builds the tool when the tool name is bound to the operation', () => {
    expect(dispatchOf({ [GET_ELEMENTS]: { operation: GET_ELEMENTS } }).tool(spec())).toBeDefined();
  });

  it('builds no tool when the name has no binding or the binding names an unregistered operation', () => {
    expect(dispatchOf({}).tool(spec())).toBeUndefined();
    expect(dispatchOf({ [GET_ELEMENTS]: { operation: 'unregistered' } }).tool(spec())).toBeUndefined();
  });
});

describe('the contract cases of the tool', () => {
  const memory = () => readerFor(() => ({ pages: [pageOf([nodeOf('a')])] }));
  const toolOver = (reader = memory()) => {
    const tool = createReadDispatch({ operations: [GET_ELEMENTS_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { [GET_ELEMENTS]: { operation: GET_ELEMENTS } } }).tool(spec());
    if (tool === undefined) throw new Error('the tool was not built');
    return tool;
  };

  it('are passed by the tool built from the spec over the memory reader', async () => {
    expect(await toolContractFailures(toolOver(), getElementsContractCases)).toEqual([]);
  });

  it('give an ok result with the returned nodes, valid against the descriptor, for a valid case', async () => {
    const tool = toolOver();
    const parsed = tool.schema.parse(getElementsContractCases.valid[0]);
    const result = await tool.run(parsed, controlOf());
    expect(result).toMatchObject({ status: 'ok', output: { nodes: [nodeOf('a')], edges: [] } });
    expect(checkToolResult(GET_ELEMENTS_DESCRIPTOR, result)).toEqual([]);
  });

  it('list a lower version as descriptor-changed with version-lowered', async () => {
    const lowered = { ...toolOver(), descriptor: { ...GET_ELEMENTS_DESCRIPTOR, version: '0.9.0' } };
    expect(await toolContractFailures(lowered, getElementsContractCases)).toContainEqual({ code: 'descriptor-changed', detail: 'version-lowered' });
  });

  it('list an open input schema as registration-refused with open-input', async () => {
    const { additionalProperties: _closed, ...openSchema } = GET_ELEMENTS_DESCRIPTOR.inputSchema;
    const open = { ...toolOver(), descriptor: { ...GET_ELEMENTS_DESCRIPTOR, inputSchema: openSchema } };
    expect(await toolContractFailures(open, getElementsContractCases)).toContainEqual({ code: 'registration-refused', detail: 'open-input' });
  });

  it('list each invalid argument a lax replacement lets reach run, by case index', async () => {
    const lax = { ...toolOver(), run: () => Promise.resolve({ status: 'failed' as const, code: 'not-run' }), schema: z.strictObject({ entities: z.array(elementRefSchema).optional(), relationships: z.array(z.unknown()).optional() }) };
    const failures = await toolContractFailures(lax, getElementsContractCases);
    const reached = failures.filter((failure) => failure.code === 'invalid-input-reached-run').map((failure) => failure.detail);
    expect(reached).toEqual(expect.arrayContaining([0, 1, 2]));
  });
});
