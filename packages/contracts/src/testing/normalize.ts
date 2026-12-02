import { z } from 'zod';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const ANNOTATIONS = new Set(['$schema', '$id', '$comment', 'title', 'description', 'default', 'examples', '$defs']);
const UNIONS = ['anyOf', 'oneOf'];
const SORTED_LISTS = ['required', 'enum'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sortKeys(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, inner]) => [key, sortKeys(inner)]));
  return value;
}

export type Resolver = (reference: string) => unknown;

/**
 * The constraints a schema and a binding must agree on, in one comparable form: references inlined, annotations dropped, a `type` implied by a
 * `const` or `enum` dropped, a single-value `enum` read as a `const`, the branches of `anyOf` and `oneOf` read as one union in a fixed order.
 */
export function normalizeSchema(node: unknown, resolve: Resolver, seen: readonly string[] = []): Json {
  if (!isRecord(node)) throw new Error('a schema node is not an object');
  if (typeof node.$ref === 'string') {
    if (seen.includes(node.$ref)) throw new Error('a schema reference is circular');
    return normalizeSchema(resolve(node.$ref), resolve, [...seen, node.$ref]);
  }
  const result: Record<string, Json> = {};
  for (const [key, value] of Object.entries(node)) {
    if (ANNOTATIONS.has(key)) continue;
    if (key === 'properties' && isRecord(value)) result[key] = Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, normalizeSchema(inner, resolve, seen)]));
    else if (UNIONS.includes(key) && Array.isArray(value)) result.union = value.map((branch) => normalizeSchema(branch, resolve, seen)).sort((a, b) => JSON.stringify(sortKeys(a)).localeCompare(JSON.stringify(sortKeys(b))));
    else if (key === 'allOf' && Array.isArray(value)) result[key] = value.map((branch) => normalizeSchema(branch, resolve, seen));
    else if ((key === 'items' || key === 'additionalProperties') && isRecord(value)) result[key] = normalizeSchema(value, resolve, seen);
    else if (SORTED_LISTS.includes(key) && Array.isArray(value)) result[key] = [...value].map((item) => item as Json).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    else result[key] = value as Json;
  }
  const choices = result.enum;
  if (Array.isArray(choices) && choices.length === 1 && choices[0] !== undefined) {
    result.const = choices[0];
    delete result.enum;
  }
  if ('const' in result || 'enum' in result) delete result.type;
  return sortKeys(result);
}

export function bindingSchema(binding: z.ZodType): unknown {
  return z.toJSONSchema(binding, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' });
}

/** The first constraint that differs, as a path, or undefined when the two are equal. */
export function firstDifference(left: Json, right: Json, path = ''): string | undefined {
  if (JSON.stringify(left) === JSON.stringify(right)) return undefined;
  if (isRecord(left) && isRecord(right)) {
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      const inner = firstDifference(left[key] ?? null, right[key] ?? null, `${path}.${key}`);
      if (inner !== undefined && (key in left || key in right)) {
        if (!(key in left) || !(key in right)) return `${path}.${key}`;
        return inner;
      }
    }
  }
  if (Array.isArray(left) && Array.isArray(right) && left.length === right.length) {
    for (let index = 0; index < left.length; index += 1) {
      const inner = firstDifference(left[index] ?? null, right[index] ?? null, `${path}[${index}]`);
      if (inner !== undefined) return inner;
    }
  }
  return path === '' ? '.' : path;
}
