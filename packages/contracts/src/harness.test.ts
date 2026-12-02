import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CONTRACT_SHAPES, defineShape, type ShapeEntry } from './shapes.ts';
import { runHarness } from './testing/harness.ts';
import { SCHEMAS_FOLDER } from './testing/schema-files.ts';

const created: string[] = [];
afterEach(() => {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'kit-harness-'));
  created.push(folder);
  return folder;
}

const SAMPLE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://neburyx-kit.example/schemas/sample',
  type: 'object',
  properties: { low: { type: 'integer', minimum: 0, maximum: 100 }, high: { type: 'integer', minimum: 0, maximum: 100 }, kind: { enum: ['a', 'b'] } },
  required: ['low', 'high'],
  additionalProperties: false,
};

const sampleBinding = z.strictObject({ low: z.number().int().min(0).max(100), high: z.number().int().min(0).max(100), kind: z.enum(['a', 'b']).optional() });
const sampleShape = defineShape(sampleBinding, (value) => (value.low > value.high ? [{ code: 'order', path: 'low' }] : []));

interface SampleOptions {
  readonly schema?: unknown;
  readonly omit?: readonly string[];
  readonly extraFiles?: Readonly<Record<string, unknown>>;
}

function sampleFolder(options: SampleOptions = {}): string {
  const folder = temporaryFolder();
  const write = (path: string, value: unknown): void => {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `${JSON.stringify(value)}\n`);
  };
  write(join(folder, 'sample.schema.json'), options.schema ?? SAMPLE_SCHEMA);
  const fixtures: Record<string, unknown> = {
    'valid/ok': { low: 1, high: 2 },
    'invalid/too-big': { low: 1, high: 101 },
    'semantic-invalid/order__reversed': { low: 5, high: 2 },
    ...options.extraFiles,
  };
  for (const [path, value] of Object.entries(fixtures)) if (!(options.omit ?? []).includes(path)) write(join(folder, 'fixtures', 'sample', `${path}.json`), value);
  return folder;
}

const messages = (folder: string, shapes: Readonly<Record<string, ShapeEntry>>): string[] => runHarness({ folder, shapes }).map((problem) => `${problem.shape}: ${problem.message}`);

describe('the harness on the real schemas', () => {
  it('finds nothing wrong', () => {
    expect(runHarness({ folder: SCHEMAS_FOLDER, shapes: CONTRACT_SHAPES })).toEqual([]);
  });
});

describe('the harness on a sample shape', () => {
  it('passes a consistent sample, a semantic fixture included', () => {
    expect(messages(sampleFolder(), { sample: sampleShape })).toEqual([]);
  });

  it('fails a schema file with no binding', () => {
    expect(messages(sampleFolder(), {})).toEqual(['sample: has a schema file and no binding']);
  });

  it('fails a binding with no schema file', () => {
    expect(messages(sampleFolder(), { sample: sampleShape, ghost: sampleShape })).toContain('ghost: has a binding and no schema file');
  });

  it('fails a shape with no valid fixture or no invalid fixture', () => {
    expect(messages(sampleFolder({ omit: ['valid/ok'] }), { sample: sampleShape })).toContain('sample: has no valid fixture');
    expect(messages(sampleFolder({ omit: ['invalid/too-big'] }), { sample: sampleShape })).toContain('sample: has no invalid fixture');
  });

  it('fails a fixture folder that belongs to no shape', () => {
    const folder = sampleFolder({ extraFiles: {} });
    mkdirSync(join(folder, 'fixtures', 'orphan', 'valid'), { recursive: true });
    expect(messages(folder, { sample: sampleShape })).toContain('orphan: has a fixture folder and no schema file');
  });

  it('fails a reference that does not resolve in the folder', () => {
    const schema = { ...SAMPLE_SCHEMA, properties: { ...SAMPLE_SCHEMA.properties, low: { $ref: 'https://neburyx-kit.example/schemas/missing' } } };
    expect(messages(sampleFolder({ schema }), { sample: sampleShape }).join('\n')).toContain('does not resolve');
  });

  it('fails a fixture the two validators judge differently', () => {
    const looser = defineShape(z.strictObject({ low: z.number().int().min(0).max(1000), high: z.number().int().min(0).max(100), kind: z.enum(['a', 'b']).optional() }));
    const result = messages(sampleFolder({ extraFiles: { 'invalid/low-big': { low: 500, high: 5 } } }), { sample: looser });
    expect(result).toContain('sample: the schema and the binding disagree on the invalid fixture low-big');
  });

  it('fails a valid fixture that is refused and an invalid fixture that is accepted', () => {
    expect(messages(sampleFolder({ extraFiles: { 'valid/bad': { low: 1, high: 500 } } }), { sample: sampleShape })).toContain('sample: the valid fixture bad is refused by the schema');
    expect(messages(sampleFolder({ extraFiles: { 'invalid/good': { low: 1, high: 2 } } }), { sample: sampleShape })).toContain('sample: the invalid fixture good is accepted by the schema');
  });

  it('fails a binding that accepts an extra property the schema forbids', () => {
    const loose = defineShape(z.looseObject({ low: z.number().int().min(0).max(100), high: z.number().int().min(0).max(100), kind: z.enum(['a', 'b']).optional() }));
    expect(messages(sampleFolder(), { sample: loose }).join('\n')).toContain('the binding accepts an extra property after the valid fixture ok');
  });

  it.each([
    ['a bound', z.strictObject({ low: z.number().int().min(0).max(99), high: z.number().int().min(0).max(100), kind: z.enum(['a', 'b']).optional() })],
    ['an enum value', z.strictObject({ low: z.number().int().min(0).max(100), high: z.number().int().min(0).max(100), kind: z.enum(['a', 'c']).optional() })],
    ['a required key', z.strictObject({ low: z.number().int().min(0).max(100), high: z.number().int().min(0).max(100).optional(), kind: z.enum(['a', 'b']).optional() })],
    ['a pattern', z.strictObject({ low: z.number().int().min(0).max(100), high: z.number().int().min(0).max(100), kind: z.string().regex(/^a$/).optional() })],
  ])('fails a binding that differs in %s', (_label, binding) => {
    expect(messages(sampleFolder(), { sample: { binding } }).join('\n')).toContain('the binding differs from the schema at');
  });

  it('fails a binding that lacks a union branch the schema has', () => {
    const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://neburyx-kit.example/schemas/sample', anyOf: [{ type: 'string' }, { type: 'integer' }] };
    const folder = sampleFolder({ schema, omit: ['valid/ok', 'invalid/too-big', 'semantic-invalid/order__reversed'], extraFiles: { 'valid/text': 'x', 'invalid/fraction': 1.5 } });
    expect(messages(folder, { sample: { binding: z.string() } }).join('\n')).toContain('the binding differs from the schema at');
  });

  it('fails a semantic fixture refused with the wrong code and one no function refuses', () => {
    expect(messages(sampleFolder({ extraFiles: { 'semantic-invalid/other__reversed': { low: 5, high: 2 } } }), { sample: sampleShape })).toContain('sample: the semantic-invalid fixture other__reversed is not refused with the code other');
    expect(messages(sampleFolder(), { sample: defineShape(sampleBinding) })).toContain('sample: the semantic-invalid fixture order__reversed has no semantic function to refuse it');
  });

  it('fails a valid fixture that breaks a semantic rule', () => {
    expect(messages(sampleFolder({ extraFiles: { 'valid/reversed': { low: 5, high: 2 } } }), { sample: sampleShape })).toContain('sample: the valid fixture reversed breaks the semantic rule order');
  });
});

describe('the harness reads the schemas folder it is given', () => {
  it('works on a copy of the real folder', () => {
    const folder = temporaryFolder();
    cpSync(SCHEMAS_FOLDER, folder, { recursive: true });
    expect(runHarness({ folder, shapes: CONTRACT_SHAPES })).toEqual([]);
  });
});
