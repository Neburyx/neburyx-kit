import type { PropertyValue } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { createSkipLedger } from './ledger.ts';
import { valuesEqual } from './values.ts';

const text = (key: string, value: string): PropertyValue => ({ key, state: 'present', dataClass: 'text', text: value });
const masked = (key: string): PropertyValue => ({ key, state: 'masked' });
const unavailable = (key: string): PropertyValue => ({ key, state: 'unavailable' });

describe('reading a value through the context', () => {
  it('gives no value for a masked or unavailable one and counts each owner and key once however often it is read', () => {
    const ledger = createSkipLedger();
    const owner = { id: 'n1', values: [masked('a'), unavailable('b'), text('c', 'x')] };
    for (let again = 0; again < 3; again += 1) {
      expect(ledger.read.value(owner, 'a')).toBeUndefined();
      expect(ledger.read.value(owner, 'b')).toBeUndefined();
    }
    expect(ledger.read.value({ id: 'n2', values: [masked('a')] }, 'a')).toBeUndefined();
    expect(ledger.read.value(owner, 'c')).toMatchObject({ text: 'x' });
    expect(ledger.entries()).toEqual([
      { code: 'masked-value', count: { quality: 'exact', value: 2, scope: 'input' } },
      { code: 'unavailable-value', count: { quality: 'exact', value: 1, scope: 'input' } },
    ]);
  });

  it('gives no value and counts nothing for a key the owner does not hold', () => {
    const ledger = createSkipLedger();
    expect(ledger.read.value({ id: 'n1', values: [] }, 'absent')).toBeUndefined();
    expect(ledger.read.value({ id: 'n1' }, 'absent')).toBeUndefined();
    expect(ledger.entries()).toEqual([]);
  });
});

describe('comparing values', () => {
  it('never finds a masked or unavailable value equal to anything, itself included', () => {
    const present = text('k', 'x');
    for (const left of [masked('k'), unavailable('k')]) {
      for (const right of [masked('k'), unavailable('k'), present, left]) expect(valuesEqual(left, right)).toBe(false);
      expect(valuesEqual(present, left)).toBe(false);
    }
    expect(valuesEqual(undefined, undefined)).toBe(false);
  });

  it('finds two present values equal only with the same class and the same canonical text', () => {
    expect(valuesEqual(text('a', 'x'), text('b', 'x'))).toBe(true);
    expect(valuesEqual(text('a', 'x'), text('a', 'y'))).toBe(false);
    expect(valuesEqual(text('a', '1'), { key: 'a', state: 'present', dataClass: 'number', text: '1' })).toBe(false);
  });
});
