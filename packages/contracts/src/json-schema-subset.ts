import { z } from 'zod';
import { isJsonValue } from './json.ts';

export const SUPPORTED_SCHEMA_KEYWORDS = [
  '$schema',
  '$defs',
  '$ref',
  'additionalProperties',
  'allOf',
  'anyOf',
  'const',
  'description',
  'enum',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'items',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'oneOf',
  'pattern',
  'properties',
  'required',
  'title',
  'type',
] as const;

const DIALECT = 'https://json-schema.org/draft/2020-12/schema';
const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const SUPPORTED = new Set<string>(SUPPORTED_SCHEMA_KEYWORDS);

export interface SchemaIssue {
  readonly code: 'invalid-schema' | 'unsupported-schema';
  readonly path: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isWhole = (value: unknown): boolean => typeof value === 'number' && Number.isInteger(value) && value >= 0;

function isPattern(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    new RegExp(value, 'u');
    return true;
  } catch {
    return false;
  }
}

function resolvePointer(root: unknown, pointer: string): unknown {
  if (!pointer.startsWith('#/')) return undefined;
  let node: unknown = root;
  for (const part of pointer.slice(2).split('/').map((piece) => piece.replaceAll('~1', '/').replaceAll('~0', '~'))) {
    if (!isRecord(node) || !(part in node)) return undefined;
    node = node[part];
  }
  return node;
}

type Walk = (node: unknown, path: string) => void;

function keywordIssue(keyword: string, value: unknown, root: unknown, path: string, schema: Walk, bad: (at: string) => void): void {
  const at = path === '' ? keyword : `${path}.${keyword}`;
  const subschemas = (list: unknown): void => {
    if (!Array.isArray(list) || list.length === 0) bad(at);
    else list.forEach((item, index) => schema(item, `${at}.${index}`));
  };
  switch (keyword) {
    case 'type':
      if (typeof value !== 'string' || !TYPES.has(value)) bad(at);
      break;
    case 'properties':
    case '$defs':
      if (!isRecord(value)) bad(at);
      else for (const [name, inner] of Object.entries(value)) schema(inner, `${at}.${name}`);
      break;
    case 'required':
      if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) bad(at);
      break;
    case 'additionalProperties':
      if (value !== false) schema(value, at);
      break;
    case 'items':
      schema(value, at);
      break;
    case 'oneOf':
    case 'anyOf':
    case 'allOf':
      subschemas(value);
      break;
    case 'enum':
      if (!Array.isArray(value) || value.length === 0 || !isJsonValue(value)) bad(at);
      break;
    case 'const':
      if (!isJsonValue(value)) bad(at);
      break;
    case 'minimum':
    case 'maximum':
    case 'exclusiveMinimum':
    case 'exclusiveMaximum':
      if (typeof value !== 'number' || !Number.isFinite(value)) bad(at);
      break;
    case 'minLength':
    case 'maxLength':
    case 'minItems':
    case 'maxItems':
      if (!isWhole(value)) bad(at);
      break;
    case 'pattern':
      if (!isPattern(value)) bad(at);
      break;
    case '$ref':
      if (typeof value !== 'string' || !isRecord(resolvePointer(root, value))) bad(at);
      break;
    case '$schema':
      if (value !== DIALECT) bad(at);
      break;
    default:
      if (typeof value !== 'string') bad(at);
  }
}

/**
 * Checks an embedded JSON Schema document against the supported subset: a draft 2020-12 document whose root is an object schema and that uses
 * only the listed keywords with well-formed values and local references. A keyword outside the list is `unsupported-schema`; a malformed
 * value, a root that is not an object schema or a reference that does not resolve is `invalid-schema`. The path names the keyword, never a value.
 */
export function checkEmbeddedSchema(document: unknown): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const walk: Walk = (node, path) => {
    if (!isRecord(node)) {
      issues.push({ code: 'invalid-schema', path });
      return;
    }
    for (const [keyword, value] of Object.entries(node)) {
      if (!SUPPORTED.has(keyword)) issues.push({ code: 'unsupported-schema', path: path === '' ? keyword : `${path}.${keyword}` });
      else keywordIssue(keyword, value, document, path, walk, (at) => issues.push({ code: 'invalid-schema', path: at }));
    }
  };
  if (!isRecord(document) || document.type !== 'object') return [{ code: 'invalid-schema', path: 'type' }];
  walk(document, '');
  return issues;
}

export type CompiledSchema = (value: unknown) => boolean;

/** Compiles a schema inside the supported subset into a checker with no code generation, or returns the issues that kept it out. */
export function compileEmbeddedSchema(document: unknown): { readonly ok: true; readonly check: CompiledSchema } | { readonly ok: false; readonly issues: SchemaIssue[] } {
  const issues = checkEmbeddedSchema(document);
  if (issues.length > 0 || !isRecord(document)) return { ok: false, issues };
  const compiled = z.fromJSONSchema(document);
  return { ok: true, check: (value) => isJsonValue(value) && compiled.safeParse(value).success };
}
