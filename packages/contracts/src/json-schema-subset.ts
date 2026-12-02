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
    if (!isRecord(node) || !Object.hasOwn(node, part)) return undefined;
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

/** The subschemas applied to the same value as `node`: its reference target and the members of its combinators. */
function sameValueChildren(node: Record<string, unknown>, root: unknown): Record<string, unknown>[] {
  const children: unknown[] = [typeof node.$ref === 'string' ? resolvePointer(root, node.$ref) : undefined];
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    const members = node[key];
    if (Array.isArray(members)) children.push(...members);
  }
  return children.filter(isRecord);
}

/** Whether following references and combinators from `start`, without reading into the value, comes back to a node already on the way. */
function returnsToItself(start: Record<string, unknown>, root: unknown): boolean {
  const onPath = new Set<Record<string, unknown>>();
  const visit = (node: Record<string, unknown>): boolean => {
    if (onPath.has(node)) return true;
    onPath.add(node);
    const found = sameValueChildren(node, root).some(visit);
    onPath.delete(node);
    return found;
  };
  return visit(start);
}

/**
 * Checks an embedded JSON Schema document against the supported subset: a draft 2020-12 document whose root is an object schema and that uses
 * only the listed keywords with well-formed values and local references. A keyword outside the list is `unsupported-schema`; a malformed
 * value, a root that is not an object schema or a reference that does not resolve is `invalid-schema`. The path names the keyword, never a value.
 */
export function checkEmbeddedSchema(document: unknown): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const visited: { node: Record<string, unknown>; path: string }[] = [];
  const walk: Walk = (node, path) => {
    if (!isRecord(node)) {
      issues.push({ code: 'invalid-schema', path });
      return;
    }
    visited.push({ node, path });
    for (const [keyword, value] of Object.entries(node)) {
      if (!SUPPORTED.has(keyword)) issues.push({ code: 'unsupported-schema', path: path === '' ? keyword : `${path}.${keyword}` });
      else keywordIssue(keyword, value, document, path, walk, (at) => issues.push({ code: 'invalid-schema', path: at }));
    }
  };
  if (!isRecord(document) || document.type !== 'object') return [{ code: 'invalid-schema', path: 'type' }];
  walk(document, '');
  if (issues.length === 0) {
    for (const { node, path } of visited) if (typeof node.$ref === 'string' && returnsToItself(node, document)) issues.push({ code: 'invalid-schema', path: path === '' ? '$ref' : `${path}.$ref` });
  }
  return issues;
}

export interface CompiledSchema {
  /** Whether a value meets the schema. */
  readonly check: (value: unknown) => boolean;
  /** The path of the first place a value fails the schema (empty for the root), or `undefined` when it meets it. Never the value. */
  readonly firstIssuePath: (value: unknown) => string | undefined;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => deepEqual(item, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

function hasType(type: string, value: unknown): boolean {
  switch (type) {
    case 'object':
      return isRecord(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    default:
      return value === null;
  }
}

const join = (path: string, part: string): string => (path === '' ? part : `${path}.${part}`);

/** The path of the first place `value` fails `node`, or `undefined` when it meets it. Written for the supported keywords only; no value is read into a path. */
function evaluate(node: Record<string, unknown>, value: unknown, root: unknown, path: string): string | undefined {
  const valid = (schema: unknown): boolean => isRecord(schema) && evaluate(schema, value, root, path) === undefined;
  const list = (key: string): unknown[] => {
    const items = node[key];
    return Array.isArray(items) ? items : [];
  };
  if (typeof node.$ref === 'string') {
    const target = resolvePointer(root, node.$ref);
    const inner = isRecord(target) ? evaluate(target, value, root, path) : path;
    if (inner !== undefined) return inner;
  }
  if (typeof node.type === 'string' && !hasType(node.type, value)) return path;
  if (Array.isArray(node.enum) && !node.enum.some((item) => deepEqual(item, value))) return path;
  if (Object.hasOwn(node, 'const') && !deepEqual(node.const, value)) return path;
  if (list('allOf').some((schema) => !valid(schema))) return path;
  if (Array.isArray(node.anyOf) && !node.anyOf.some((schema) => valid(schema))) return path;
  if (Array.isArray(node.oneOf) && node.oneOf.filter((schema) => valid(schema)).length !== 1) return path;
  if (typeof value === 'number') {
    if (typeof node.minimum === 'number' && value < node.minimum) return path;
    if (typeof node.maximum === 'number' && value > node.maximum) return path;
    if (typeof node.exclusiveMinimum === 'number' && value <= node.exclusiveMinimum) return path;
    if (typeof node.exclusiveMaximum === 'number' && value >= node.exclusiveMaximum) return path;
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (typeof node.minLength === 'number' && length < node.minLength) return path;
    if (typeof node.maxLength === 'number' && length > node.maxLength) return path;
    if (typeof node.pattern === 'string' && !new RegExp(node.pattern, 'u').test(value)) return path;
  }
  if (Array.isArray(value)) {
    if (typeof node.minItems === 'number' && value.length < node.minItems) return path;
    if (typeof node.maxItems === 'number' && value.length > node.maxItems) return path;
    if (isRecord(node.items)) {
      for (const [index, item] of value.entries()) {
        const failing = evaluate(node.items, item, root, join(path, String(index)));
        if (failing !== undefined) return failing;
      }
    }
  }
  if (isRecord(value)) {
    const properties = isRecord(node.properties) ? node.properties : {};
    for (const key of list('required')) if (typeof key === 'string' && !Object.hasOwn(value, key)) return join(path, key);
    for (const [key, item] of Object.entries(value)) {
      const declared = Object.hasOwn(properties, key);
      const schema = declared ? properties[key] : node.additionalProperties;
      if (schema === false) return path;
      if (isRecord(schema)) {
        const failing = evaluate(schema, item, root, declared ? join(path, key) : path);
        if (failing !== undefined) return declared ? failing : path;
      }
    }
  }
  return undefined;
}

/** Compiles a schema inside the supported subset into a checker with no code generation, or returns the issues that kept it out. */
export function compileEmbeddedSchema(document: unknown): { readonly ok: true; readonly compiled: CompiledSchema } | { readonly ok: false; readonly issues: SchemaIssue[] } {
  const issues = checkEmbeddedSchema(document);
  if (issues.length > 0 || !isRecord(document)) return { ok: false, issues };
  const firstIssuePath = (value: unknown): string | undefined => (isJsonValue(value) ? evaluate(document, value, document, '') : '');
  return { ok: true, compiled: { check: (value) => firstIssuePath(value) === undefined, firstIssuePath } };
}
