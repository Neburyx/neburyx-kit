import { describe, expect, it } from 'vitest';
import { checkToolResult, parseToolDescriptor, parseToolResult, TOOL_KINDS, type ToolDescriptor, type ToolKind } from './tool.ts';

const descriptor: ToolDescriptor = {
  name: 'count_items',
  version: '1.0.0',
  kind: 'analysis',
  costClass: 'low',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  outputSchema: { type: 'object', properties: { total: { type: 'integer', minimum: 0 } }, required: ['total'], additionalProperties: false },
};
const cited = [{ kind: 'read' as const, key: 'c1' }];

describe('tool descriptor', () => {
  it('accepts a well formed descriptor', () => {
    expect(parseToolDescriptor(descriptor).ok).toBe(true);
  });

  it('names the schema and the keyword for an unsupported keyword, never a value', () => {
    const result = parseToolDescriptor({ ...descriptor, inputSchema: { type: 'object', properties: { text: { type: 'string', format: 'email' } } } });
    expect(result).toEqual({ ok: false, issues: [{ path: 'inputSchema.properties.text.format', code: 'unsupported-schema' }] });
  });

  it('refuses an embedded schema whose root is not an object schema, a bad pattern and a dangling reference', () => {
    for (const schema of [{ type: 'array' }, { type: 'object', properties: { a: { type: 'string', pattern: '(' } } }, { type: 'object', properties: { a: { $ref: '#/$defs/none' } } }]) {
      const result = parseToolDescriptor({ ...descriptor, outputSchema: schema });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.every((issue) => issue.code === 'invalid-schema' && issue.path.startsWith('outputSchema'))).toBe(true);
    }
  });

  it('does not compile a kind outside the three', () => {
    // @ts-expect-error a kind outside `read`, `analysis` and `screening` is a type error
    const outside: ToolDescriptor = { ...descriptor, kind: 'write' };
    expect(outside.kind).toBe('write');
  });

  it('refuses a result whose coverage scopes disagree, naming the place', () => {
    const coverage = { scope: 'input', retrieved: { quality: 'exact', value: 1, scope: 'page' }, notRetrieved: { quality: 'exact', value: 0, scope: 'not-retrieved' }, uncounted: 0 };
    expect(parseToolResult({ status: 'ok', output: {}, citations: cited, coverage })).toEqual({ ok: false, issues: [{ path: 'coverage.retrieved.scope', code: 'retrieved-scope-mismatch' }] });
  });

  it('keeps the kinds a closed list', () => {
    const kinds: readonly ToolKind[] = TOOL_KINDS;
    const check = (kind: ToolKind): string => {
      switch (kind) {
        case 'read':
        case 'analysis':
        case 'screening':
          return kind;
        default: {
          const never: never = kind;
          return never;
        }
      }
    };
    expect(kinds.map(check)).toEqual(['read', 'analysis', 'screening']);
  });
});

describe('tool result', () => {
  it('accepts an output that meets the output schema', () => {
    const result = parseToolResult({ status: 'ok', output: { total: 3 }, citations: cited });
    expect(result.ok && checkToolResult(descriptor, result.value)).toEqual([]);
  });

  it('refuses an output that does not meet the output schema', () => {
    const result = parseToolResult({ status: 'ok', output: { total: -1 }, citations: cited });
    expect(result.ok && checkToolResult(descriptor, result.value)).toEqual([{ code: 'output-schema-mismatch', path: 'output' }]);
  });

  it('asks a read or analysis result that carries output for citations, and not a screening one', () => {
    const result = parseToolResult({ status: 'ok', output: { total: 3 }, citations: [] });
    expect(result.ok && checkToolResult(descriptor, result.value)).toEqual([{ code: 'citations-required', path: 'citations' }]);
    expect(result.ok && checkToolResult({ ...descriptor, kind: 'screening' }, result.value)).toEqual([]);
  });

  it('checks nothing of a refused or failed result, which carries no output', () => {
    for (const status of ['refused', 'failed'] as const) {
      const result = parseToolResult({ status, code: 'over-budget' });
      expect(result.ok && checkToolResult(descriptor, result.value)).toEqual([]);
    }
  });
});
