import type { ScreeningList } from '../src/index.ts';

/** A small hand-written list of invented names for the unit tests. */
export const smallList = (overrides: Partial<ScreeningList> = {}): ScreeningList => ({
  listId: 'list-a',
  version: '2026.1',
  provenance: { source: 'Invented test list', publishedAt: '2026-01-15' },
  entries: [
    { entryId: 'e1', names: ['Marvelo Quentrix', 'M. Quentrix'], identifiers: [{ kind: 'serial', value: '+1 (555) 010-0142' }, { kind: 'mail', value: 'Quentrix@example.test' }] },
    { entryId: 'e2', names: ['Zandria Holmeg'], identifiers: [{ kind: 'serial', value: '555-0100' }] },
    { entryId: 'e3', names: ['Brivok Tanshel'], identifiers: [] },
  ],
  ...overrides,
});
