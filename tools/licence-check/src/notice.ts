import { readInside } from './contained.ts';
import type { Violation } from './violation.ts';

export const NOTICE_FILE = 'NOTICE';
export const THIRD_PARTY_HEADING = 'Third-party packages in the resolved dependency tree (pnpm-lock.yaml):';
const ENTRY = /^(@?[^@\s|]+(?:\/[^@\s|]+)?)@(\S+) \| (\S.*)$/;

export const MISSING_LICENCE = 'NONE';
export const HEADER_FILE = 'config/notice-header.txt';
const HEADER_NAMES = ['the product name line', 'the copyright line', 'the blank line after the copyright', 'the "developed by" line'];

export function checkHeader(header: string, expected: string): Violation[] {
  const lines = header.replace(/\n+$/, '').split('\n');
  const wanted = expected.replace(/\n+$/, '').split('\n');
  const violations: Violation[] = [];
  wanted.forEach((line, index) => {
    if (lines[index] !== line) violations.push({ subject: `NOTICE line ${index + 1}`, message: `${HEADER_NAMES[index] ?? 'a header line'} was changed from ${HEADER_FILE}` });
  });
  if (lines.length > wanted.length) violations.push({ subject: `NOTICE line ${wanted.length + 1}`, message: `the header holds a line beyond the ${wanted.length} in ${HEADER_FILE}` });
  return violations;
}

export function formatNotice(header: string, entries: readonly NoticeEntry[]): string {
  const lines = [...entries].sort((first, second) => (first.identity < second.identity ? -1 : first.identity > second.identity ? 1 : 0)).map((entry) => `${entry.identity} | ${entry.licence}`);
  return `${header}\n\n${THIRD_PARTY_HEADING}\n\n${lines.join('\n')}\n`;
}

export interface NoticeEntry {
  readonly identity: string;
  readonly licence: string;
}

export interface ParsedNotice {
  readonly header: string;
  readonly hasSection: boolean;
  readonly entries: readonly NoticeEntry[];
  readonly violations: readonly Violation[];
}

export function parseNotice(text: string): ParsedNotice {
  const lines = text.split('\n');
  const headingAt = lines.indexOf(THIRD_PARTY_HEADING);
  if (headingAt === -1) return { header: text.replace(/\n+$/, ''), hasSection: false, entries: [], violations: [] };
  const violations: Violation[] = [];
  const entries: NoticeEntry[] = [];
  const seen = new Set<string>();
  lines.slice(headingAt + 1).forEach((line, offset) => {
    if (line.trim() === '') return;
    const match = ENTRY.exec(line);
    if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
      violations.push({ subject: `NOTICE line ${headingAt + offset + 2}`, message: 'is not a package entry of the form name@version | licence' });
      return;
    }
    const identity = `${match[1]}@${match[2]}`;
    if (seen.has(identity)) {
      violations.push({ subject: identity, message: 'appears more than once in NOTICE' });
      return;
    }
    seen.add(identity);
    entries.push({ identity, licence: match[3] });
  });
  return { header: lines.slice(0, headingAt).join('\n').replace(/\n+$/, ''), hasSection: true, entries, violations };
}

export function readNotice(root: string): { notice: ParsedNotice | undefined; violations: readonly Violation[] } {
  const text = readInside(root, NOTICE_FILE);
  if (text === undefined) return { notice: undefined, violations: [{ subject: NOTICE_FILE, message: 'is missing' }] };
  const notice = parseNotice(text);
  if (!notice.hasSection) return { notice, violations: [{ subject: NOTICE_FILE, message: 'has no third-party section' }] };
  return { notice, violations: notice.violations };
}
