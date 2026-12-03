import type { JsonValue } from '@neburyx-kit/contracts';

const isObject = (value: JsonValue): value is { [key: string]: JsonValue } => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether two JSON values are equal: object keys in any order, array items in order, numbers and text compared as they are. */
export function jsonEqual(left: JsonValue, right: JsonValue): boolean {
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((item, index) => {
      const other = right[index];
      return other !== undefined && jsonEqual(item, other);
    });
  if (isObject(left)) {
    if (!isObject(right)) return false;
    const names = Object.keys(left);
    return names.length === Object.keys(right).length && names.every((name) => {
      const mine = left[name];
      const theirs = right[name];
      return mine !== undefined && theirs !== undefined && Object.hasOwn(right, name) && jsonEqual(mine, theirs);
    });
  }
  return left === right;
}
