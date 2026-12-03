import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { ToolImplementation } from './index.ts';
import { toolContractFailures } from './testing/index.ts';
import { INPUT_SCHEMA, OUTPUT_SCHEMA, descriptorOf, fixtureTool, okResult } from '../test-support/tool-fixtures.ts';

const cases = { descriptor: descriptorOf('read_items'), valid: [{ item: 'a' }, { item: 'b' }], invalid: [{ item: 3 }, {}, { item: 'a', raw: 'x' }] };
const changedInput = { ...INPUT_SCHEMA, properties: { item: { type: 'string' }, extra: { type: 'string' } } };
const withSchemas = (replacement: Partial<{ inputSchema: unknown; outputSchema: unknown; version: string }>): ToolImplementation => ({
  ...fixtureTool('read_items'),
  descriptor: descriptorOf('read_items', replacement as never),
  schema: replacement.inputSchema === changedInput ? z.strictObject({ item: z.string(), extra: z.string() }) : z.strictObject({ item: z.string() }),
});

describe('the contract harness', () => {
  it('lists nothing for a conforming tool', async () => {
    expect(await toolContractFailures(fixtureTool('read_items'), cases)).toEqual([]);
  });

  it('passes a replacement that keeps the descriptor, on the cases of the tool it replaces', async () => {
    expect(await toolContractFailures(fixtureTool('read_items', { descriptor: descriptorOf('read_items', { version: '1.3.0' }), result: () => okResult(5) }), cases)).toEqual([]);
  });

  it('fails a replacement that changes the input schema', async () => {
    const changed = withSchemas({ inputSchema: changedInput, version: '2.0.0' });
    const codes = (await toolContractFailures(changed, cases)).map((failure) => failure.code);
    expect(codes).toContain('descriptor-changed');
    expect(codes).toContain('valid-input-refused');
  });

  it('fails a replacement that changes the output schema', async () => {
    const failures = await toolContractFailures(withSchemas({ outputSchema: { ...OUTPUT_SCHEMA, properties: { found: { type: 'string' } } } }), cases);
    expect(failures.map((failure) => failure.code)).toContain('descriptor-changed');
  });

  it('lists a Zod schema that disagrees with the contract on a case', async () => {
    const looser: ToolImplementation = { ...fixtureTool('read_items'), schema: z.strictObject({ item: z.union([z.string(), z.number()]) }) };
    const failures = await toolContractFailures(looser, cases);
    expect(failures).toContainEqual({ code: 'invalid-input-reached-run', detail: 0 });
    expect(failures).toContainEqual({ code: 'schema-disagreement', detail: 0 });
  });

  it('lists a valid input whose result is not a contract result of the descriptor', async () => {
    const failures = await toolContractFailures(fixtureTool('read_items', { result: () => ({ ...okResult(), output: { found: 'x' } }) }), cases);
    expect(failures).toContainEqual({ code: 'result-invalid', detail: 0 });
  });

  it('lists a tool the set refuses to register and a contract that does not parse', async () => {
    const refused = await toolContractFailures({ ...fixtureTool('read_items'), descriptor: { name: 'x' } }, cases);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((failure) => failure.code === 'registration-refused')).toBe(true);
    expect(await toolContractFailures(fixtureTool('read_items'), { ...cases, descriptor: { name: 'x' } })).toEqual([{ code: 'contract-invalid' }]);
  });
});
