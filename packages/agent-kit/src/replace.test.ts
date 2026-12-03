import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { createToolSet, type ToolImplementation, type ToolWrapper } from './index.ts';
import { INPUT_SCHEMA, OUTPUT_SCHEMA, descriptorOf, fixtureTool, okResult } from '../test-support/tool-fixtures.ts';

const cases = { descriptor: descriptorOf('read_items'), valid: [{ item: 'a' }, { item: 'b' }], invalid: [{ item: 3 }, {}, { item: 'a', raw: 'x' }] };
const controlOf = () => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
const changedInput = { ...INPUT_SCHEMA, properties: { item: { type: 'string' }, extra: { type: 'string' } } };
const withSchemas = (replacement: Partial<{ inputSchema: unknown; outputSchema: unknown; version: string }>): ToolImplementation => ({
  ...fixtureTool('read_items'),
  descriptor: descriptorOf('read_items', replacement as never),
  schema: replacement.inputSchema === changedInput ? z.strictObject({ item: z.string(), extra: z.string() }) : z.strictObject({ item: z.string() }),
});

describe('replace', () => {
  it('runs the replacement under the same offered name and holds its descriptor', async () => {
    const starter: Record<string, unknown>[] = [];
    const replacement: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { calls: starter }));
    expect(set.replace('read_items', fixtureTool('read_items', { calls: replacement, descriptor: descriptorOf('read_items', { version: '1.1.0' }) })).ok).toBe(true);
    expect(set.offers().map((offer) => offer.name)).toEqual(['read_items']);
    await set.dispatch({ callId: 'c', name: 'read_items', args: { item: 'a' } }, controlOf());
    expect([starter.length, replacement.length]).toEqual([0, 1]);
  });

  it('refuses a replacement with a changed input or output schema, whatever its version', () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    for (const changed of [{ inputSchema: changedInput }, { outputSchema: { ...OUTPUT_SCHEMA, required: [] } }, { inputSchema: changedInput, version: '2.0.0' }]) {
      const result = set.replace('read_items', withSchemas(changed));
      expect(result.ok).toBe(false);
      expect(!result.ok && result.issues.map((issue) => issue.code)).toContain('schema-changed');
    }
  });

  it('refuses a replacement with a lowered version or another name or kind', () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items', { descriptor: descriptorOf('read_items', { version: '1.2.0' }) }));
    const codes = (tool: ToolImplementation): string[] => { const result = set.replace('read_items', tool); return result.ok ? [] : result.issues.map((issue) => issue.code); };
    expect(codes(withSchemas({ version: '1.1.0' }))).toEqual(['version-lowered']);
    expect(codes(fixtureTool('other_name', { descriptor: descriptorOf('other_name', { version: '1.2.0' }) }))).toEqual(['name-changed']);
    expect(codes({ ...fixtureTool('read_items'), descriptor: descriptorOf('read_items', { kind: 'analysis', version: '1.2.0' }) })).toEqual(['kind-changed']);
  });

  it('keeps the wrappers of a wrapped tool in front of the replacement', async () => {
    const log: string[] = [];
    const wrapper: ToolWrapper = (args, control, inner) => { log.push('wrapped'); return inner(args, control); };
    const calls: Record<string, unknown>[] = [];
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    set.wrap('read_items', wrapper);
    set.replace('read_items', fixtureTool('read_items', { calls }));
    await set.dispatch({ callId: 'c', name: 'read_items', args: { item: 'a' } }, controlOf());
    expect(log).toEqual(['wrapped']);
    expect(calls).toHaveLength(1);
  });

  it('refuses to replace a name the set does not hold, or a dropped tool, and leaves the set unchanged', () => {
    const set = createToolSet();
    set.addStarter(fixtureTool('read_items'));
    set.drop('read_items');
    const refused = { ok: false, issues: [{ path: 'name', code: 'not-held' }] };
    expect(set.replace('read_items', fixtureTool('read_items'))).toEqual(refused);
    expect(set.replace('never_held', fixtureTool('never_held'))).toEqual(refused);
    expect(set.entries()).toEqual([]);
  });
});
