import type { ToolDescriptor, ToolResult } from '@neburyx-kit/contracts';
import { z } from 'zod';
import type { ToolImplementation } from '../src/index.ts';

export const INPUT_SCHEMA = { type: 'object', properties: { item: { type: 'string' } }, required: ['item'], additionalProperties: false };
export const OUTPUT_SCHEMA = { type: 'object', properties: { found: { type: 'integer' } }, required: ['found'], additionalProperties: false };

export function descriptorOf(name: string, extra: Partial<ToolDescriptor> = {}): ToolDescriptor {
  return { name, version: '1.0.0', kind: 'read', costClass: 'low', inputSchema: INPUT_SCHEMA, outputSchema: OUTPUT_SCHEMA, ...extra };
}

export const okResult = (found = 1): ToolResult => ({ status: 'ok', output: { found }, citations: [{ kind: 'read', key: 'read-1' }] });

/** A fixture tool over a single typed argument; `calls` records the arguments each run received. */
export function fixtureTool(name: string, options: { readonly calls?: Record<string, unknown>[]; readonly descriptor?: unknown; readonly result?: () => unknown } = {}): ToolImplementation {
  return {
    descriptor: options.descriptor ?? descriptorOf(name),
    description: `Reads ${name}.`,
    schema: z.strictObject({ item: z.string() }),
    run: (args) => {
      options.calls?.push({ ...args });
      // the cast is deliberate: tests feed results that are not contract results to the set
      return Promise.resolve((options.result?.() ?? okResult()) as ToolResult);
    },
  };
}
