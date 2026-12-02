import { describe, expect, it } from 'vitest';
import { compareDateTimes, compareDates, compareLocalDateTimes, compareNumbers, isValidDate, isValidInstant } from './temporal.ts';
import { parseAmount, parseInstant, parseNode } from './values.ts';

const sign = (value: number): number => Math.sign(value);

describe('comparators', () => {
  it('orders numbers exactly, negatives and different lengths included', () => {
    const ordered = ['-2', '-1.5', '-0.5', '0', '0.05', '1.25', '9', '10', '10.5', '100'];
    for (let index = 0; index + 1 < ordered.length; index += 1) {
      expect(sign(compareNumbers(ordered[index] ?? '', ordered[index + 1] ?? ''))).toBe(-1);
      expect(sign(compareNumbers(ordered[index + 1] ?? '', ordered[index] ?? ''))).toBe(1);
    }
    expect(compareNumbers('12.5', '12.5')).toBe(0);
    expect(compareNumbers('90071992547409930000', '9007199254740993')).toBe(1);
  });

  it('orders dates', () => {
    expect(compareDates('2026-01-02', '2026-01-10')).toBe(-1);
    expect(compareDates('2026-01-10', '2026-01-10')).toBe(0);
  });

  it('orders date-times whose fractions have different lengths', () => {
    expect(compareDateTimes('2026-01-02T03:04:05Z', '2026-01-02T03:04:05.5Z')).toBe(-1);
    expect(compareDateTimes('2026-01-02T03:04:05.50Z', '2026-01-02T03:04:05.5Z')).toBe(0);
    expect(compareDateTimes('2026-01-02T03:04:05.123456789Z', '2026-01-02T03:04:05.12345679Z')).toBe(-1);
    expect(compareLocalDateTimes('2026-01-02T03:04:05', '2026-01-02T03:04:05.1')).toBe(-1);
  });
});

describe('calendar rules', () => {
  it.each([['2024-02-29', true], ['2025-02-29', false], ['2026-04-31', false], ['2026-12-31', true], ['1900-02-29', false], ['2000-02-29', true]])('says %s is %s', (text, expected) => {
    expect(isValidDate(text)).toBe(expected);
    expect(isValidInstant(`${text}T00:00:00Z`)).toBe(expected);
  });
});

describe('parsers', () => {
  it('refuses an instant that names no day, with its code and no value', () => {
    expect(parseInstant('2026-02-30T00:00:00Z')).toEqual({ ok: false, issues: [{ path: '', code: 'invalid-instant' }] });
  });

  it('refuses a node that repeats a value key', () => {
    const ref = { sourceId: 's', entityType: 't', stableId: 'i' };
    expect(parseNode({ ref, values: [{ key: 'a', state: 'masked' }, { key: 'a', state: 'unavailable' }] })).toEqual({ ok: false, issues: [{ path: 'values.1.key', code: 'duplicate-value-key' }] });
  });

  it('parses an amount', () => {
    expect(parseAmount({ value: '12.5', unit: 'unit-a' }).ok).toBe(true);
    expect(parseAmount({ value: '12.50', unit: 'unit-a' }).ok).toBe(false);
  });
});
