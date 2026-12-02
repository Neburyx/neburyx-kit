import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ShapeEntry } from '../shapes.ts';
import { bindingSchema, firstDifference, normalizeSchema } from './normalize.ts';
import { compileShape, createAjv, listFixtures, listSchemaFiles, type SchemaFile } from './schema-files.ts';

export interface HarnessProblem {
  readonly shape: string;
  readonly message: string;
}

export interface HarnessOptions {
  readonly folder: string;
  readonly shapes: Readonly<Record<string, ShapeEntry>>;
}

const KINDS = ['valid', 'invalid', 'semantic-invalid'] as const;
const EXTRA_PROPERTY = '__extra_property_probe__';
const REF_PATTERN = /"\$ref"\s*:\s*"([^"]+)"/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fixtureFolders(folder: string): string[] {
  const path = join(folder, 'fixtures');
  return existsSync(path) ? readdirSync(path) : [];
}

function unresolvedReferences(files: readonly SchemaFile[]): HarnessProblem[] {
  const ids = new Set(files.map((file) => file.document.$id));
  return files.flatMap((file) =>
    [...JSON.stringify(file.document).matchAll(REF_PATTERN)]
      .map((match) => match[1] ?? '')
      .filter((reference) => !reference.startsWith('#') && !ids.has(reference))
      .map((reference) => ({ shape: file.name, message: `the reference ${reference} does not resolve in the schemas folder` })),
  );
}

function semanticProblems(name: string, entry: ShapeEntry, fixture: { name: string; value: unknown }, kind: string): HarnessProblem[] {
  const issues = entry.semantic?.(fixture.value) ?? [];
  if (kind === 'valid') return issues.length === 0 ? [] : [{ shape: name, message: `the valid fixture ${fixture.name} breaks the semantic rule ${issues[0]?.code ?? ''}` }];
  const code = fixture.name.split('__')[0] ?? '';
  if (entry.semantic === undefined) return [{ shape: name, message: `the semantic-invalid fixture ${fixture.name} has no semantic function to refuse it` }];
  return issues.some((issue) => issue.code === code) ? [] : [{ shape: name, message: `the semantic-invalid fixture ${fixture.name} is not refused with the code ${code}` }];
}

function shapeProblems(name: string, entry: ShapeEntry, files: readonly SchemaFile[], options: HarnessOptions, validate: (value: unknown) => boolean): HarnessProblem[] {
  const problems: HarnessProblem[] = [];
  const fixtures = Object.fromEntries(KINDS.map((kind) => [kind, listFixtures(name, kind, options.folder)]));
  if ((fixtures.valid ?? []).length === 0) problems.push({ shape: name, message: 'has no valid fixture' });
  if ((fixtures.invalid ?? []).length === 0) problems.push({ shape: name, message: 'has no invalid fixture' });
  for (const kind of KINDS) {
    for (const fixture of fixtures[kind] ?? []) {
      const byAjv = validate(fixture.value);
      const byBinding = entry.binding.safeParse(fixture.value).success;
      if (byAjv !== byBinding) problems.push({ shape: name, message: `the schema and the binding disagree on the ${kind} fixture ${fixture.name}` });
      const expected = kind !== 'invalid';
      if (byAjv !== expected) problems.push({ shape: name, message: `the ${kind} fixture ${fixture.name} is ${byAjv ? 'accepted' : 'refused'} by the schema` });
      if (kind !== 'invalid' && byAjv && byBinding) problems.push(...semanticProblems(name, entry, fixture, kind));
    }
  }
  for (const fixture of fixtures.valid ?? []) {
    if (!isRecord(fixture.value)) continue;
    const probe = { ...fixture.value, [EXTRA_PROPERTY]: 1 };
    if (!validate(probe) && entry.binding.safeParse(probe).success) problems.push({ shape: name, message: `the binding accepts an extra property after the valid fixture ${fixture.name}` });
  }
  const document = files.find((file) => file.name === name)?.document;
  if (document !== undefined) {
    const resolve = (reference: string): unknown => files.find((file) => file.document.$id === reference)?.document;
    try {
      const difference = firstDifference(normalizeSchema(document, resolve), normalizeSchema(bindingSchema(entry.binding), resolve));
      if (difference !== undefined) problems.push({ shape: name, message: `the binding differs from the schema at ${difference}` });
    } catch (error) {
      problems.push({ shape: name, message: `the schemas could not be compared: ${error instanceof Error ? error.message : 'unknown error'}` });
    }
  }
  return problems;
}

/** Holds every binding equal to its schema, and every fixture to its verdict, for the schemas in one folder. */
export function runHarness(options: HarnessOptions): HarnessProblem[] {
  const files = listSchemaFiles(options.folder);
  const names = new Set(files.map((file) => file.name));
  const problems: HarnessProblem[] = [];
  for (const name of Object.keys(options.shapes)) if (!names.has(name)) problems.push({ shape: name, message: 'has a binding and no schema file' });
  for (const folder of fixtureFolders(options.folder)) if (!names.has(folder)) problems.push({ shape: folder, message: 'has a fixture folder and no schema file' });
  problems.push(...unresolvedReferences(files));
  if (problems.some((problem) => problem.message.includes('does not resolve'))) return problems;
  const ajv = createAjv(files);
  for (const file of files) {
    const entry = options.shapes[file.name];
    if (entry === undefined) {
      problems.push({ shape: file.name, message: 'has a schema file and no binding' });
      continue;
    }
    problems.push(...shapeProblems(file.name, entry, files, options, compileShape(ajv, files, file.name)));
  }
  return problems;
}
