import { readInside } from './contained.ts';
import { CheckCouldNotRun } from './errors.ts';
import { LISTED_LICENCE, WEAK_COPYLEFT_LICENCE } from './spdx.ts';
import type { Violation } from './violation.ts';

export const EXCEPTIONS_FILE = 'config/licence-exceptions.txt';
export const REFUSED_FILE = 'config/refused-packages.txt';
const EXCEPTION_FIELDS = 4;
const VIA_FIELD = /^via (\S+(?: > \S+)*)$/;
const BUILT_IN_REFUSED_NAMES = ['igraph'];
const DATE = /^approved (\d{4})-(\d{2})-(\d{2})$/;
const IDENTITY = /^@?[^@\s|]+(?:\/[^@\s|]+)?@\S+$/;

export interface LicenceException {
  readonly identity: string;
  readonly licence: string;
  readonly line: number;
  /** For the Unlicense only: the dependency path to the package, outermost first, ending at its one dependent. */
  readonly via?: readonly string[];
}

function significantLines(text: string): Array<{ text: string; line: number }> {
  return text.split('\n').flatMap((raw, index) => {
    const trimmed = raw.trim();
    return trimmed === '' || trimmed.startsWith('#') ? [] : [{ text: trimmed, line: index + 1 }];
  });
}

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseExceptions(text: string): { exceptions: LicenceException[]; violations: Violation[] } {
  const exceptions: LicenceException[] = [];
  const violations: Violation[] = [];
  const seen = new Set<string>();
  for (const { text: line, line: number } of significantLines(text)) {
    const subject = `${EXCEPTIONS_FILE} line ${number}`;
    const fields = line.split('|').map((field) => field.trim());
    const [identity, licence, approval, reason, route] = fields;
    const wantsRoute = licence === LISTED_LICENCE;
    const via = route === undefined ? undefined : VIA_FIELD.exec(route)?.[1]?.split(' > ');
    if (fields.length !== (wantsRoute ? EXCEPTION_FIELDS + 1 : EXCEPTION_FIELDS) || identity === undefined || licence === undefined || approval === undefined || reason === undefined || !IDENTITY.test(identity) || licence === '' || reason === '' || (wantsRoute && (via === undefined || !via.every((step) => IDENTITY.test(step))))) {
      violations.push({ subject, message: wantsRoute ? 'must read: name@version | Unlicense | approved YYYY-MM-DD | reason | via name@version > name@version, with every field filled' : 'must read: name@version | licence | approved YYYY-MM-DD | reason, with every field filled' });
      continue;
    }
    const date = DATE.exec(approval);
    if (date === null || !isRealDate(Number(date[1]), Number(date[2]), Number(date[3]))) {
      violations.push({ subject, message: 'has no valid approval date (approved YYYY-MM-DD)' });
      continue;
    }
    if (licence !== WEAK_COPYLEFT_LICENCE && licence !== LISTED_LICENCE) {
      violations.push({ subject, message: `names ${licence}, and only ${WEAK_COPYLEFT_LICENCE} and ${LISTED_LICENCE} can be excepted` });
      continue;
    }
    if (seen.has(identity)) {
      violations.push({ subject, message: `repeats the exception for ${identity}` });
      continue;
    }
    seen.add(identity);
    exceptions.push({ identity, licence, line: number, ...(via === undefined ? {} : { via }) });
  }
  return { exceptions, violations };
}

export function readExceptions(root: string): { exceptions: LicenceException[]; violations: Violation[] } {
  const text = readInside(root, EXCEPTIONS_FILE);
  return text === undefined ? { exceptions: [], violations: [] } : parseExceptions(text);
}

export function readRefusedNames(root: string): ReadonlySet<string> {
  const text = readInside(root, REFUSED_FILE);
  if (text === undefined) throw new CheckCouldNotRun(`${REFUSED_FILE} is missing`);
  return new Set([...BUILT_IN_REFUSED_NAMES, ...significantLines(text).map((entry) => entry.text)]);
}
