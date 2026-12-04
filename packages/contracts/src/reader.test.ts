import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { compileEmbeddedSchema, SUPPORTED_SCHEMA_KEYWORDS } from './json-schema-subset.ts';
import { createOperationRegistry, parseReadRequest, parseReadResult, RegistrationError, type OperationDescriptor, type Reader, type ReadRequest, type ReadResult } from './reader.ts';

const parameters = {
  type: 'object',
  properties: { limit: { type: 'integer', minimum: 1 }, filter: { type: 'object', properties: { tag: { type: 'string', maxLength: 8 } }, required: ['tag'], additionalProperties: false } },
  required: ['limit'],
  additionalProperties: false,
};
const v1: OperationDescriptor = { name: 'list_links', version: '1.0.0', parameters };
const v2: OperationDescriptor = { ...v1, version: '2.0.0' };

describe('read request', () => {
  it('has exactly the keys the contract names', () => {
    type Keys = keyof ReadRequest;
    const keys: Record<Keys, true> = { operation: true, version: true, parameters: true, limits: true, continuation: true };
    expect(Object.keys(keys).sort()).toEqual(['continuation', 'limits', 'operation', 'parameters', 'version']);
    for (const field of ['query', 'statement', 'cypher', 'sql', 'text']) expect(parseReadRequest({ operation: 'x', parameters: {}, [field]: 'MATCH (n)' }).ok).toBe(false);
  });
});

describe('registration', () => {
  it('throws a coded error with no value in the message', () => {
    const cases: [OperationDescriptor[], string][] = [
      [[v1, v1], 'duplicate-operation'],
      [[{ ...v1, parameters: { type: 'array' } }], 'invalid-schema'],
      [[{ ...v1, parameters: { type: 'object', properties: { a: { type: 'string', format: 'email' } } } }], 'unsupported-schema'],
      [[{ ...v1, name: 'Bad Name' }], 'invalid-operation'],
    ];
    for (const [descriptors, code] of cases) {
      let error: unknown;
      try {
        createOperationRegistry(descriptors);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(RegistrationError);
      expect((error as RegistrationError).code).toBe(code);
      expect((error as RegistrationError).message).not.toContain('email');
    }
  });
});

describe('check', () => {
  const registry = createOperationRegistry([v1, v2]);
  const single = createOperationRegistry([v1]);

  it('refuses an unknown field as an invalid request and an unregistered operation or version after it', () => {
    expect(single.check({ operation: 'list_links', parameters: { limit: 1 }, query: 'x' })).toEqual({ ok: false, code: 'invalid-request', path: '' });
    expect(single.check({ operation: 'nothing', parameters: {} })).toEqual({ ok: false, code: 'unregistered-operation', path: 'operation' });
    expect(single.check({ operation: 'list_links', version: '9.9.9', parameters: { limit: 1 } })).toEqual({ ok: false, code: 'unregistered-operation', path: 'version' });
  });

  it('needs a version when more than one is registered and resolves the only one otherwise', () => {
    expect(registry.check({ operation: 'list_links', parameters: { limit: 1 } })).toEqual({ ok: false, code: 'invalid-request', path: 'version' });
    expect(registry.check({ operation: 'list_links', version: '2.0.0', parameters: { limit: 1 } }).ok).toBe(true);
    expect(single.check({ operation: 'list_links', parameters: { limit: 1 } }).ok).toBe(true);
  });

  it('names the failing parameter and never its value', () => {
    const secret = 'SECRET-VALUE';
    const cases: [unknown, string][] = [
      [{ limit: secret }, 'parameters.limit'],
      [{}, 'parameters.limit'],
      [{ limit: 1, [secret]: 1 }, 'parameters'],
      [{ limit: 1, filter: { tag: 5 } }, 'parameters.filter.tag'],
      [{ limit: 1, filter: {} }, 'parameters.filter.tag'],
      [{ limit: () => 1 }, 'parameters'],
      [{ limit: Number.NaN }, 'parameters'],
      [{ limit: undefined }, 'parameters'],
      [{ limit: 1n }, 'parameters'],
    ];
    for (const [value, path] of cases) {
      const result = single.check({ operation: 'list_links', parameters: value });
      expect(result).toEqual({ ok: false, code: 'invalid-parameters', path });
      expect(JSON.stringify(result)).not.toContain(secret);
    }
    const cyclic: Record<string, unknown> = { limit: 1 };
    cyclic.self = cyclic;
    expect(single.check({ operation: 'list_links', parameters: cyclic })).toEqual({ ok: false, code: 'invalid-parameters', path: 'parameters' });
  });

  it('accepts any text as a value', () => {
    expect(createOperationRegistry([{ name: 'find', version: '1.0.0', parameters: { type: 'object', properties: { q: { type: 'string' } } } }]).check({ operation: 'find', parameters: { q: 'MATCH (n) RETURN n' } }).ok).toBe(true);
  });
});

describe('the supported keywords act as Ajv does', () => {
  const cases: Record<string, { schema: Record<string, unknown>; values: unknown[] }> = {
    type: { schema: { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'number' }, c: { type: 'boolean' }, d: { type: 'null' }, e: { type: 'array' }, f: { type: 'string' } } }, values: [{ a: 1.0 }, { a: 1.5 }, { b: 1.5 }, { b: '1' }, { c: 0 }, { d: null }, { d: 0 }, { e: {} }, { f: 1 }] },
    properties: { schema: { type: 'object', properties: { a: { type: 'string' } } }, values: [{}, { a: 'x' }, { a: 1 }, { z: 1 }] },
    required: { schema: { type: 'object', properties: { a: {} }, required: ['a'] }, values: [{}, { a: null }, { a: 1 }] },
    additionalProperties: { schema: { type: 'object', properties: { a: {} }, additionalProperties: { type: 'string' } }, values: [{ a: 1 }, { b: 'x' }, { b: 1 }] },
    additionalPropertiesFalse: { schema: { type: 'object', properties: { a: {} }, additionalProperties: false }, values: [{}, { a: 1 }, { b: 1 }] },
    items: { schema: { type: 'object', properties: { a: { type: 'array', items: { type: 'integer' } } } }, values: [{ a: [] }, { a: [1, 2] }, { a: [1, 'x'] }] },
    enum: { schema: { type: 'object', properties: { a: { enum: ['x', 1, null, { k: 1 }] } } }, values: [{ a: 'x' }, { a: 1 }, { a: null }, { a: { k: 1 } }, { a: 'y' }, { a: { k: 2 } }] },
    const: { schema: { type: 'object', properties: { a: { const: { k: [1] } } } }, values: [{ a: { k: [1] } }, { a: { k: [2] } }, { a: 1 }] },
    minimum: { schema: { type: 'object', properties: { a: { type: 'number', minimum: 2 } } }, values: [{ a: 1 }, { a: 2 }, { a: 3 }] },
    maximum: { schema: { type: 'object', properties: { a: { type: 'number', maximum: 2 } } }, values: [{ a: 1 }, { a: 2 }, { a: 3 }] },
    exclusiveMinimum: { schema: { type: 'object', properties: { a: { type: 'number', exclusiveMinimum: 2 } } }, values: [{ a: 2 }, { a: 2.1 }, { a: 1 }] },
    exclusiveMaximum: { schema: { type: 'object', properties: { a: { type: 'number', exclusiveMaximum: 2 } } }, values: [{ a: 2 }, { a: 1.9 }, { a: 3 }] },
    minLength: { schema: { type: 'object', properties: { a: { type: 'string', minLength: 2 } } }, values: [{ a: '' }, { a: 'a' }, { a: 'ab' }, { a: '\u{1F600}' }] },
    maxLength: { schema: { type: 'object', properties: { a: { type: 'string', maxLength: 1 } } }, values: [{ a: '' }, { a: 'a' }, { a: 'ab' }, { a: '\u{1F600}' }] },
    minItems: { schema: { type: 'object', properties: { a: { type: 'array', minItems: 2 } } }, values: [{ a: [] }, { a: [1] }, { a: [1, 2] }] },
    maxItems: { schema: { type: 'object', properties: { a: { type: 'array', maxItems: 1 } } }, values: [{ a: [] }, { a: [1] }, { a: [1, 2] }] },
    pattern: { schema: { type: 'object', properties: { a: { type: 'string', pattern: '^[a-z]+$' } } }, values: [{ a: 'abc' }, { a: 'ABC' }, { a: '' }, { a: 'abc\n' }, { a: 5 }] },
    oneOf: { schema: { type: 'object', properties: { a: { oneOf: [{ type: 'integer' }, { type: 'number', minimum: 0 }] } } }, values: [{ a: 1 }, { a: 1.5 }, { a: -1.5 }, { a: 'x' }] },
    anyOf: { schema: { type: 'object', properties: { a: { anyOf: [{ type: 'integer' }, { type: 'string' }] } } }, values: [{ a: 1 }, { a: 'x' }, { a: 1.5 }, { a: null }] },
    allOf: { schema: { type: 'object', properties: { a: { allOf: [{ type: 'number', minimum: 1 }, { type: 'number', maximum: 3 }] } } }, values: [{ a: 0 }, { a: 2 }, { a: 4 }] },
    refAndDefs: { schema: { type: 'object', $defs: { n: { type: 'integer', minimum: 0 } }, properties: { a: { $ref: '#/$defs/n' }, b: { type: 'array', items: { $ref: '#/$defs/n' } } } }, values: [{ a: 1 }, { a: -1 }, { b: [1, 2] }, { b: [1, -2] }] },
    inheritedNames: { schema: { type: 'object', properties: { a: {} }, additionalProperties: false }, values: [{ toString: 1 }, { constructor: 1 }, JSON.parse('{"__proto__":1}') as unknown, { a: 1 }] },
    inheritedRequired: { schema: { type: 'object', properties: { constructor: {} }, required: ['constructor'] }, values: [{}, { constructor: 1 }] },
    metadata: { schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', title: 't', description: 'd', type: 'object', properties: { a: { title: 'x', description: 'y', type: 'string' } } }, values: [{ a: 'x' }, { a: 1 }] },
  };

  it('covers every allow-listed keyword', () => {
    const used = new Set(Object.values(cases).flatMap((entry) => JSON.stringify(entry.schema).match(/"[$A-Za-z]+"(?=:)/g) ?? []).map((key) => key.slice(1, -1)));
    for (const keyword of SUPPORTED_SCHEMA_KEYWORDS) expect(used.has(keyword), keyword).toBe(true);
  });

  for (const [keyword, entry] of Object.entries(cases)) {
    it(`agrees on ${keyword}`, () => {
      const compiled = compileEmbeddedSchema(entry.schema);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;
      // `ownProperties` makes Ajv read a JSON document by its own keys, as JSON means; by default it counts inherited names such as `constructor` as present.
      const validate = new Ajv2020({ strict: true, allErrors: true, ownProperties: true }).compile(entry.schema);
      for (const value of entry.values) expect(compiled.compiled.check(value), JSON.stringify(value)).toBe(validate(value));
    });
  }
});

describe('a reference that reads nothing of the value', () => {
  const loops: Record<string, unknown>[] = [
    { type: 'object', $defs: { a: { $ref: '#/$defs/a' } }, properties: { x: { $ref: '#/$defs/a' } } },
    { type: 'object', $defs: { a: { $ref: '#/$defs/b' }, b: { allOf: [{ $ref: '#/$defs/a' }] } }, properties: { x: { $ref: '#/$defs/a' } } },
  ];

  it('is refused at registration as an invalid schema, naming the keyword', () => {
    for (const parameters of loops) {
      let error: unknown;
      try {
        createOperationRegistry([{ name: 'loop', version: '1.0.0', parameters }]);
      } catch (caught) {
        error = caught;
      }
      expect((error as RegistrationError).code).toBe('invalid-schema');
      expect((error as RegistrationError).path).toContain('$ref');
    }
  });

  it('still allows a reference that reads into the value before it comes back', () => {
    const tree = { type: 'object', $defs: { n: { type: 'object', properties: { next: { $ref: '#/$defs/n' } }, additionalProperties: false } }, properties: { root: { $ref: '#/$defs/n' } } };
    const registry = createOperationRegistry([{ name: 'tree', version: '1.0.0', parameters: tree }]);
    expect(registry.check({ operation: 'tree', parameters: { root: { next: { next: {} } } } }).ok).toBe(true);
  });
});

describe('read result', () => {
  it('keeps two pages, the second stopping on budget, with counts and status', () => {
    const coverage = { scope: 'page', retrieved: { quality: 'exact', value: 1, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
    expect(parseReadResult({ status: 'ok', elements: [], coverage, continuation: 'p2' }).ok).toBe(true);
    expect(parseReadResult({ status: 'partial', elements: [], coverage, notRead: [{ code: 'budget' }] })).toEqual({ ok: false, issues: [{ path: 'continuation', code: 'budget-without-continuation' }] });
    expect(parseReadResult({ status: 'partial', elements: [], coverage, continuation: 'p3', notRead: [{ code: 'budget' }] }).ok).toBe(true);
  });
});

describe('a read result with values cut to a limit', () => {
  const coverage = { scope: 'page', retrieved: { quality: 'exact', value: 2, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
  const end = (id: string) => ({ sourceId: 's1', entityType: 'node-a', stableId: id });
  const cut = { key: 'note', state: 'present', dataClass: 'text', text: 'abcd', truncated: { limit: 4 } };
  const leftOut = { key: 'size', state: 'unavailable', truncated: { limit: 4 } };
  const page = (values: readonly unknown[]) => ({
    status: 'ok',
    elements: [
      { ref: end('n1'), values },
      { ref: { form: 'stored', sourceId: 's1', type: 'rel-a', from: 'node-a', to: 'node-a', stableId: 'r1' }, from: end('n1'), to: end('n2'), direction: 'directed', values },
    ],
    coverage,
  });

  it('refuses a label with a missing or invalid limit or an extra key', () => {
    for (const truncated of [{}, { limit: 0 }, { limit: -1 }, { limit: 2.5 }, { limit: 4, unit: 'bytes' }]) {
      expect(parseReadResult(page([{ ...cut, truncated }])).ok).toBe(false);
      expect(parseReadResult(page([{ ...leftOut, truncated }])).ok).toBe(false);
    }
  });

  it('keeps the label on node and edge values, byte for byte', () => {
    const input = page([cut, leftOut]);
    const parsed = parseReadResult(input);
    expect(parsed).toEqual({ ok: true, value: input });
    expect(JSON.stringify(parsed.ok ? parsed.value : undefined)).toBe(JSON.stringify(input));
  });

  it('reads a page with no label exactly as before', () => {
    const input = page([{ key: 'note', state: 'present', dataClass: 'text', text: 'abcd' }, { key: 'size', state: 'unavailable' }]);
    const parsed = parseReadResult(input);
    expect(JSON.stringify(parsed.ok ? parsed.value : undefined)).toBe(JSON.stringify(input));
  });
});

describe('the Reader port', () => {
  const fake: Reader = {
    read(_request: ReadRequest, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) return Promise.reject(new Error('aborted'));
      return Promise.resolve({ status: 'refused', code: 'not-authorized' });
    },
  };

  it('returns a result and rejects once the signal is aborted', async () => {
    const request = { operation: 'x', parameters: {} };
    await expect(fake.read(request, new AbortController().signal)).resolves.toEqual({ status: 'refused', code: 'not-authorized' });
    const controller = new AbortController();
    controller.abort();
    await expect(fake.read(request, controller.signal)).rejects.toThrow('aborted');
  });
});
