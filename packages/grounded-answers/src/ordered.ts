/** The data classes a ranking can be verified over. */
export const ORDERED_CLASSES: ReadonlySet<string> = new Set(['number', 'date', 'dateTime', 'localDateTime']);

export const TIME_CLASSES: ReadonlySet<string> = new Set(['date', 'dateTime', 'localDateTime']);

/** A finite decimal as canonical text (no plus sign, no leading or trailing zeros, no exponent, no negative zero), or undefined for anything else. The one reader of numbers of the ranking check, for the values it holds and the figure a sentence writes. */
export function decimalKey(input: unknown): string | undefined {
  const text = typeof input === 'number' ? (Number.isFinite(input) ? String(input) : '') : typeof input === 'string' ? input.trim() : '';
  const match = /^([-+]?)(\d*)(?:\.(\d*))?(?:[eE]([-+]?\d+))?$/u.exec(text);
  if (match === null) return undefined;
  const [, sign = '', whole = '', fraction = '', exponent = '0'] = match;
  if (whole === '' && fraction === '') return undefined;
  const shift = Number(exponent);
  if (!Number.isInteger(shift) || Math.abs(shift) > 400) return undefined;
  let digits = whole + fraction;
  let point = whole.length + shift;
  if (point < 0) {
    digits = '0'.repeat(-point) + digits;
    point = 0;
  } else if (point > digits.length) digits += '0'.repeat(point - digits.length);
  const integer = digits.slice(0, point).replace(/^0+/u, '') || '0';
  const decimals = digits.slice(point).replace(/0+$/u, '');
  const magnitude = decimals === '' ? integer : `${integer}.${decimals}`;
  return sign === '-' && magnitude !== '0' ? `-${magnitude}` : magnitude;
}

/** The order of two canonical decimals, exact: no rounding through a binary number. */
function compareDecimals(first: string, second: string): number {
  const negative = (text: string): boolean => text.startsWith('-');
  if (negative(first) !== negative(second)) return negative(first) ? -1 : 1;
  const [firstWhole = '', firstFraction = ''] = first.replace('-', '').split('.');
  const [secondWhole = '', secondFraction = ''] = second.replace('-', '').split('.');
  const length = Math.max(firstFraction.length, secondFraction.length);
  const left = firstWhole + firstFraction.padEnd(length, '0');
  const right = secondWhole + secondFraction.padEnd(length, '0');
  const order = left.length !== right.length ? left.length - right.length : left < right ? -1 : left > right ? 1 : 0;
  return negative(first) ? -Math.sign(order) : Math.sign(order);
}

const validDay = (year: number, month: number, day: number): boolean => month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate() - (month === 2 && !((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 1 : 0);

const validClock = (hours: number, minutes: number, seconds: number): boolean => hours <= 23 && minutes <= 59 && seconds <= 59;

/**
 * A moment of one data class as an ordered key, with the class and the calendar checked first: a calendar day (`date`: the day, no time; the key of the contract, at midnight), a `localDateTime` (a time is required; the fixed-width text of the moment key) and a zoned `dateTime`
 * (an instant in nanoseconds, as decimal text, so that two spellings of one instant are one value). Nothing for text that is not a whole, valid value of the class. It never reads the time zone or locale of the host. The keys of a `date` and a `localDateTime` are text that orders as the contracts' comparators order canonical values; the key of a `dateTime` is a count of nanoseconds, compared as a `BigInt`.
 */
export function temporalKey(dataClass: string, text: string): string | undefined {
  if (dataClass === 'date') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
    return match !== null && validDay(Number(match[1]), Number(match[2]), Number(match[3])) ? `${text}T00:00:00.000000000` : undefined;
  }
  if (dataClass === 'localDateTime') {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?$/u.exec(text);
    if (match === null || !validDay(Number(match[1]), Number(match[2]), Number(match[3])) || !validClock(Number(match[4]), Number(match[5]), Number(match[6]))) return undefined;
    return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${(match[7] ?? '').padEnd(9, '0')}`;
  }
  if (dataClass === 'dateTime') {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})(?:\[[^\]]*\])?$/u.exec(text);
    if (match === null || !validDay(Number(match[1]), Number(match[2]), Number(match[3])) || !validClock(Number(match[4]), Number(match[5]), Number(match[6]))) return undefined;
    const offset = match[8] ?? 'Z';
    if (offset !== 'Z' && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4, 6)) > 59)) return undefined;
    const offsetSeconds = offset === 'Z' ? 0 : (offset.startsWith('-') ? -1 : 1) * (Number(offset.slice(1, 3)) * 3600 + Number(offset.slice(4, 6)) * 60);
    const day = new Date(0);
    day.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    day.setUTCHours(Number(match[4]), Number(match[5]), Number(match[6]), 0);
    return String((BigInt(day.getTime()) - BigInt(offsetSeconds) * 1000n) * 1_000_000n + BigInt((match[7] ?? '').padEnd(9, '0')));
  }
  return undefined;
}

export const compareValues = (dataClass: string, first: string, second: string): number => (dataClass === 'number' ? compareDecimals(first, second) : dataClass === 'dateTime' ? (BigInt(first) < BigInt(second) ? -1 : BigInt(first) > BigInt(second) ? 1 : 0) : first < second ? -1 : first > second ? 1 : 0);
