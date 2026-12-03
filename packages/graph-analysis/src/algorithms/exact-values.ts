const INSTANT = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{1,9}))?Z$/u;
const NANOS_PER_SECOND = 1_000_000_000n;

/** Days from 1970-01-01 to a day of the proleptic Gregorian calendar (the days-from-civil method), right for years 0000 to 0099 and for leap days. */
function daysFromCivil(year: number, month: number, day: number): number {
  const shifted = month <= 2 ? year - 1 : year;
  const era = Math.floor(shifted / 400);
  const yearOfEra = shifted - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}

/** An instant as whole nanoseconds since the epoch, with no floating-point number in the result; the instant must be one the contract accepts. */
export function epochNanoseconds(instant: string): bigint {
  const match = INSTANT.exec(instant);
  if (match === null) throw new RangeError('not an instant');
  const [, year, month, day, hour, minute, second, fraction] = match;
  const days = daysFromCivil(Number(year), Number(month), Number(day));
  const seconds = BigInt(days) * 86_400n + BigInt(Number(hour) * 3_600 + Number(minute) * 60 + Number(second));
  return seconds * NANOS_PER_SECOND + BigInt((fraction ?? '').padEnd(9, '0'));
}

export const secondsToNanoseconds = (seconds: number): bigint => BigInt(seconds) * NANOS_PER_SECOND;

/** A non-negative decimal as a whole number of units of 10^-scale. */
export interface Decimal {
  readonly digits: bigint;
  readonly scale: number;
}

export function parseDecimal(text: string): Decimal {
  const [whole = '', fraction = ''] = text.split('.');
  return { digits: BigInt(`${whole}${fraction}`), scale: fraction.length };
}

/** The decimal's digits at a scale that is not smaller than its own. */
export const atScale = (value: Decimal, scale: number): bigint => value.digits * 10n ** BigInt(scale - value.scale);

/** A decimal in the contract's canonical amount form: no trailing zero after the point, no point for a whole number, `0` for zero. */
export function formatDecimal(digits: bigint, scale: number): string {
  const text = digits.toString().padStart(scale + 1, '0');
  const whole = text.slice(0, text.length - scale);
  const fraction = text.slice(text.length - scale).replace(/0+$/u, '');
  return fraction === '' ? whole : `${whole}.${fraction}`;
}
