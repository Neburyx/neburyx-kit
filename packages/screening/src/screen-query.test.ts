import { describe, expect, it } from 'vitest';
import { screen } from './index.ts';
import { smallList } from '../test-support/lists.ts';

const lists = [smallList()];
const code = (query: Parameters<typeof screen>[1], options?: Parameters<typeof screen>[2]): string | undefined => {
  const outcome = screen(lists, query, options);
  return outcome.ok ? undefined : outcome.code;
};

describe('refusing a query before anything is compared', () => {
  it('refuses a query with no name and no identifier', () => {
    expect(code({})).toBe('no-terms');
    expect(code({ names: [], identifiers: [] })).toBe('no-terms');
  });

  it('refuses more than 10 names or more than 10 identifiers, and accepts 10', () => {
    const names = Array.from({ length: 11 }, (_, index) => `Name ${index}`);
    const identifiers = Array.from({ length: 11 }, (_, index) => ({ kind: 'serial', value: String(index) }));
    expect(code({ names })).toBe('too-many-terms');
    expect(code({ identifiers })).toBe('too-many-terms');
    expect(code({ names: names.slice(0, 10), identifiers: identifiers.slice(0, 10) })).toBeUndefined();
  });

  it('refuses a term over 256 characters, and accepts one of 256', () => {
    expect(code({ names: ['x'.repeat(257)] })).toBe('term-too-long');
    expect(code({ identifiers: [{ kind: 'serial', value: 'x'.repeat(257) }] })).toBe('term-too-long');
    expect(code({ names: ['x'.repeat(256)] })).toBeUndefined();
  });

  it('refuses a term that normalizes to nothing, never claiming an exact count for it', () => {
    expect(code({ names: ['!!!'] })).toBe('empty-term');
    expect(code({ names: ['Marvelo Quentrix', '--'] })).toBe('empty-term');
    expect(code({ identifiers: [{ kind: 'serial', value: ' - / ' }] })).toBe('empty-term');
  });

  it('compares nothing when it refuses: a counting matcher is never called', () => {
    let calls = 0;
    const counting = { id: 'count', version: '1', kind: 'name' as const, compare: () => { calls += 1; return undefined; } };
    screen(lists, { names: ['x'.repeat(257)] }, { matchers: [counting] });
    screen(lists, { names: ['a'] }, { matchers: [counting], limit: 0 });
    expect(calls).toBe(0);
  });
});
