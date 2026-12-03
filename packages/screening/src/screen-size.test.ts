import { expect, it } from 'vitest';
import type { ScreeningList } from './index.ts';
import { generateScreeningSet } from './testing/index.ts';
import { run } from '../test-support/run.ts';

it('screens a generated list of 100000 entries with one name each within the default budget and under 5 seconds', () => {
  const { list } = generateScreeningSet({ seed: 6, entries: 100000, cases: 0 });
  const started = performance.now();
  const result = run([list], { names: [list.entries[5]?.names[0] ?? ''] });
  const seconds = (performance.now() - started) / 1000;
  expect(result.scanned).toBeLessThanOrEqual(1_000_000);
  expect(result.scanned).toBe(300000);
  expect(result.complete).toBe(true);
  expect(result.matches[0]?.entryId).toBe(list.entries[5]?.entryId);
  expect(seconds).toBeLessThan(5);
});

it('stops with the run incomplete when 20 names per entry need more than the budget', () => {
  const names = Array.from({ length: 20 }, (_, index) => `Alpha${index} Beta`);
  const list: ScreeningList = { listId: 'wide', version: '1', provenance: { source: 'Invented test list' }, entries: Array.from({ length: 20000 }, (_, index) => ({ entryId: `e${index}`, names, identifiers: [] })) };
  const result = run([list], { names: ['Gamma Delta'] });
  expect(result.complete).toBe(false);
  expect(result.scanned).toBe(1_000_000);
});
