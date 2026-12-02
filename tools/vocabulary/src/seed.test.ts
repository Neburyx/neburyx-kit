import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseWordList } from './words.ts';

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

describe('the seed word list', () => {
  it('equals the expected seed of the two shipped packs, entry for entry', () => {
    expect(parseWordList(read('../../../config/domain-words.txt')).sort()).toEqual(parseWordList(read('../expected-seed.txt')).sort());
  });

  it('holds only lower-case words and underscore-joined identifiers', () => {
    for (const entry of parseWordList(read('../../../config/domain-words.txt'))) expect(entry).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });

  it('explains in its header how a neutral use is allowed', () => {
    const header = read('../../../config/domain-words.txt').split('\n').filter((line) => line.startsWith('#')).join(' ');
    expect(header).toContain('allowlist');
  });
});
