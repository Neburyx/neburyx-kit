import { describe, expect, it } from 'vitest';
import { compareDateTimes, compareDates, compareLocalDateTimes, compareNumbers, isValidDate, isValidInstant } from './temporal.ts';
import { checkValue, parseAmount, parseInstant, parseNode, propertyValueSchema, rankedValueSchema } from './values.ts';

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

describe('a value cut to a limit', () => {
  const ref = { sourceId: 's', entityType: 't', stableId: 'i' };
  const text = { key: 'note', state: 'present', dataClass: 'text', text: 'abc' };
  const leftOut = { key: 'size', state: 'unavailable' };
  const refused = (value: unknown): boolean => !propertyValueSchema.safeParse(value).success;

  it('refuses a label with no limit, a limit that is not a positive whole number, or an extra key', () => {
    for (const truncated of [{}, { limit: 0 }, { limit: -4 }, { limit: 1.5 }, { limit: '4' }, { limit: Number.MAX_SAFE_INTEGER + 1 }, { limit: 4, bytes: 9 }, true, 4, null]) {
      expect(refused({ ...text, truncated })).toBe(true);
      expect(refused({ ...leftOut, truncated })).toBe(true);
    }
  });

  it('refuses the label on a value that is masked, or present in a class other than text', () => {
    const label = { truncated: { limit: 8 } };
    expect(refused({ key: 'k', state: 'masked', ...label })).toBe(true);
    for (const value of [
      { key: 'k', state: 'present', dataClass: 'other', text: 'abc' },
      { key: 'k', state: 'present', dataClass: 'number', text: '12' },
      { key: 'k', state: 'present', dataClass: 'boolean', text: 'true' },
      { key: 'k', state: 'present', dataClass: 'date', text: '2026-01-02' },
      { key: 'k', state: 'present', dataClass: 'dateTime', text: '2026-01-02T03:04:05Z' },
      { key: 'k', state: 'present', dataClass: 'localDateTime', text: '2026-01-02T03:04:05' },
      { key: 'k', state: 'present', dataClass: 'list', text: '[1, 2]' },
    ]) expect(refused({ ...value, ...label })).toBe(true);
  });

  it('refuses a cut text longer than its limit in UTF-8 bytes, with its code and no value', () => {
    expect(parseNode({ ref, values: [{ ...text, text: 'abcde', truncated: { limit: 4 } }] })).toEqual({ ok: false, issues: [{ path: 'values.0.text', code: 'truncated-over-limit' }] });
    expect(parseNode({ ref, values: [{ ...text, text: 'üü', truncated: { limit: 3 } }] })).toEqual({ ok: false, issues: [{ path: 'values.0.text', code: 'truncated-over-limit' }] });
  });

  it('keeps the label of a cut text and of a value left out, as given', () => {
    const values = [{ ...text, text: 'üü', truncated: { limit: 4 } }, { ...text, key: 'empty', text: '', truncated: { limit: 1 } }, { ...leftOut, truncated: { limit: 4 } }];
    const parsed = parseNode({ ref, values });
    expect(parsed).toEqual({ ok: true, value: { ref, values } });
    expect(JSON.stringify(parsed.ok ? parsed.value : undefined)).toBe(JSON.stringify({ ref, values }));
  });

  it('leaves a value with no label exactly as before', () => {
    for (const value of [text, leftOut, { key: 'k', state: 'masked' }, { key: 'k', state: 'present', dataClass: 'other', text: '' }]) {
      const parsed = propertyValueSchema.safeParse(value);
      expect(parsed.success && JSON.stringify(parsed.data)).toBe(JSON.stringify(value));
      expect(parsed.success && checkValue(parsed.data)).toEqual([]);
    }
  });

  it('is not a value a ranking rests on', () => {
    expect(rankedValueSchema.safeParse({ ...text, truncated: { limit: 8 } }).success).toBe(false);
    expect(rankedValueSchema.safeParse({ ...leftOut, truncated: { limit: 8 } }).success).toBe(false);
  });
});
