import { describe, expect, it } from 'vitest';
import type { ScreeningList } from './index.ts';
import { run } from '../test-support/run.ts';
import { explain } from './explain.ts';

describe('the explanation of a match', () => {
  it('is built from the reason codes and their values only', () => {
    expect(explain([{ code: 'exact' }])).toBe('same value after normalization');
    expect(explain([{ code: 'token-order' }])).toBe('same words in another order');
    expect(explain([{ code: 'edit-distance', detail: 1 }])).toBe('differs by 1 character');
    expect(explain([{ code: 'edit-distance', detail: 2 }])).toBe('differs by 2 characters');
    expect(explain([{ code: 'token-order' }, { code: 'edit-distance', detail: 2 }])).toBe('same words in another order; differs by 2 characters');
    expect(explain([{ code: 'other' }])).toBe('matched by other');
  });

  it('is exactly the text of the match reasons and holds none of the names', () => {
    const list: ScreeningList = { listId: 'l', version: '1', provenance: { source: 's' }, entries: [{ entryId: 'e1', names: ['Marvelo Quentrix'], identifiers: [] }] };
    for (const name of ['Quentrix Marvelo', 'Marvelo Quentrx', 'Marvelo Quentrix']) {
      const [match] = run([list], { names: [name] }).matches;
      expect(match?.explanation).toBe(explain(match?.reasons ?? []));
      expect(match?.explanation.toLowerCase()).not.toContain('quentri');
    }
  });
});
