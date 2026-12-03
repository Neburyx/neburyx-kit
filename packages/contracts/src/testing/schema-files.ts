import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';

const SCHEMAS_NEXT_TO_PACKAGE = fileURLToPath(new URL('../../schemas', import.meta.url));
const SCHEMAS_IN_CHECKOUT = fileURLToPath(new URL('../../../../schemas', import.meta.url));

/** The schemas folder shipped inside the installed package, or the checkout's own folder when run from source. */
export function defaultSchemasFolder(): string {
  return existsSync(SCHEMAS_NEXT_TO_PACKAGE) ? SCHEMAS_NEXT_TO_PACKAGE : SCHEMAS_IN_CHECKOUT;
}

export const SCHEMAS_FOLDER = defaultSchemasFolder();
const SCHEMA_SUFFIX = '.schema.json';

export interface SchemaFile {
  readonly name: string;
  readonly document: Record<string, unknown>;
}

export interface Fixture {
  readonly shape: string;
  readonly kind: string;
  readonly name: string;
  readonly value: unknown;
}

export class UnreadableJsonError extends Error {
  readonly shape: string;
  readonly file: string;

  constructor(path: string) {
    const parts = path.split(sep);
    const at = parts.lastIndexOf('fixtures');
    const shape = at === -1 ? basename(path).replace(SCHEMA_SUFFIX, '') : (parts[at + 1] ?? '');
    super(`${basename(path)} is not valid JSON`);
    this.name = 'UnreadableJsonError';
    this.shape = shape;
    this.file = basename(path);
  }
}

/** Reports an unreadable file by name only: a JSON parse message can quote the text. */
export function readJson(path: string): unknown {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return parsed;
  } catch {
    throw new UnreadableJsonError(path);
  }
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${path} is not a JSON object`);
  return Object.fromEntries(Object.entries(value));
}

export function listSchemaFiles(folder: string = SCHEMAS_FOLDER): SchemaFile[] {
  return readdirSync(folder)
    .filter((file) => file.endsWith(SCHEMA_SUFFIX))
    .sort()
    .map((file) => ({ name: file.slice(0, -SCHEMA_SUFFIX.length), document: asRecord(readJson(join(folder, file)), file) }));
}

export function listFixtures(shape: string, kind: string, folder: string = SCHEMAS_FOLDER): Fixture[] {
  const path = join(folder, 'fixtures', shape, kind);
  let files: string[];
  try {
    files = readdirSync(path).filter((file) => file.endsWith('.json')).sort();
  } catch {
    return [];
  }
  return files.map((file) => ({ shape, kind, name: file.slice(0, -'.json'.length), value: readJson(join(path, file)) }));
}

export function createAjv(files: readonly SchemaFile[]): Ajv2020 {
  const ajv = new Ajv2020({ strict: true, allErrors: true, coerceTypes: false, useDefaults: false, removeAdditional: false });
  for (const file of files) ajv.addSchema(file.document);
  return ajv;
}

export function compileShape(ajv: Ajv2020, files: readonly SchemaFile[], name: string): ValidateFunction {
  const document = files.find((file) => file.name === name)?.document;
  const id = document?.$id;
  if (typeof id !== 'string') throw new Error(`schema ${name} has no $id`);
  const validate = ajv.getSchema(id);
  if (validate === undefined) throw new Error(`schema ${name} did not compile`);
  return validate;
}
