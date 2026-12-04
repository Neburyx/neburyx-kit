import type { PropertyValue } from '@neburyx-kit/contracts';

/** Whether a value carries the `truncated` label: a text cut to a limit (only its start) or a value left out over one. */
export function isCut(value: PropertyValue): boolean {
  return 'truncated' in value && value.truncated !== undefined;
}

/**
 * Whether two values are equal. A masked or unavailable value is never equal to anything, itself included, and neither is a value that carries
 * `truncated` (a cut text holds only the start of the real text); other present values are equal when they have the same class and the same
 * canonical text.
 */
export function valuesEqual(left: PropertyValue | undefined, right: PropertyValue | undefined): boolean {
  if (left === undefined || right === undefined || left.state !== 'present' || right.state !== 'present' || isCut(left) || isCut(right)) return false;
  return left.dataClass === right.dataClass && left.text === right.text;
}
