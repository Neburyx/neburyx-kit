import { z } from 'zod';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const MAX_JSON_DEPTH = 64;

/** Whether a value is JSON: no `undefined`, function, symbol, `BigInt`, non-finite number, class instance or cycle. */
export function isJsonValue(value: unknown, depth = 0, path: readonly unknown[] = []): boolean {
  if (depth > MAX_JSON_DEPTH) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || path.includes(value)) return false;
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1, [...path, value]));
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.values(value).every((item) => isJsonValue(item, depth + 1, [...path, value]));
}

/** A JSON object whose values are JSON. The check on the values is a run-time rule: a JSON document cannot hold the values it refuses. */
export const jsonObjectSchema = z.record(z.string(), z.unknown()).refine((value) => isJsonValue(value), { message: 'not a JSON object' });
