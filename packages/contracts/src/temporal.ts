const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const FRACTION_DIGITS = 9;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Whether a date written as `YYYY-MM-DD` exists in the calendar. The grammar is checked by the shape; this checks the day against the month. */
export function isValidDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const length = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
  return length !== undefined && day >= 1 && day <= length;
}

/** Whether an instant (or a local date-time) names a day that exists. */
export const isValidInstant = isValidDate;

function padFraction(text: string): string {
  const [whole = '', fraction = ''] = text.replace(/Z$/, '').split('.');
  return `${whole}.${fraction.padEnd(FRACTION_DIGITS, '0')}`;
}

const order = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** Orders two dates written as `YYYY-MM-DD`. */
export const compareDates = (left: string, right: string): number => order(left, right);

/** Orders two UTC instants, fractions of different lengths included. */
export const compareDateTimes = (left: string, right: string): number => order(padFraction(left), padFraction(right));

/** Orders two date-times with no zone, fractions of different lengths included. */
export const compareLocalDateTimes = (left: string, right: string): number => order(padFraction(left), padFraction(right));

function splitDecimal(text: string): { negative: boolean; whole: string; fraction: string } {
  const negative = text.startsWith('-');
  const [whole = '', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  return { negative, whole, fraction };
}

function compareMagnitude(left: { whole: string; fraction: string }, right: { whole: string; fraction: string }): number {
  if (left.whole.length !== right.whole.length) return left.whole.length < right.whole.length ? -1 : 1;
  const whole = order(left.whole, right.whole);
  if (whole !== 0) return whole;
  const width = Math.max(left.fraction.length, right.fraction.length);
  return order(left.fraction.padEnd(width, '0'), right.fraction.padEnd(width, '0'));
}

/** Orders two canonical decimals exactly, with no floating-point step. */
export function compareNumbers(left: string, right: string): number {
  const a = splitDecimal(left);
  const b = splitDecimal(right);
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const magnitude = compareMagnitude(a, b);
  return a.negative ? -magnitude : magnitude;
}
