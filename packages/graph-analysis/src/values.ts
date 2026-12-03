import type { PropertyValue } from '@neburyx-kit/contracts';

/** Whether two values are equal. A masked or unavailable value is never equal to anything, itself included; present values are equal when they have the same class and the same canonical text. */
export function valuesEqual(left: PropertyValue | undefined, right: PropertyValue | undefined): boolean {
  if (left === undefined || right === undefined || left.state !== 'present' || right.state !== 'present') return false;
  return left.dataClass === right.dataClass && left.text === right.text;
}
