import { compareDates, compareDateTimes, compareLocalDateTimes, compareNumbers } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { decimalKey, temporalKey } from './index.ts';
import { compareValues } from './ordered.ts';

/** A small deterministic generator: the pairs are the same on every run. */
const generator = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
};
const pad = (value: number, width: number): string => String(value).padStart(width, '0');
const sign = (value: number): number => Math.sign(value);

describe('the readers of ordered values, through the package entry', () => {
  it('refuses an exponent shift beyond 400 and accepts one at the limit', () => {
    expect(decimalKey('1e400')).toBe(`1${'0'.repeat(400)}`);
    expect(decimalKey('1e401')).toBeUndefined();
    expect(decimalKey('1e-400')).toBe(`0.${'0'.repeat(399)}1`);
    expect(decimalKey('1e-401')).toBeUndefined();
    expect(decimalKey('1e+401')).toBeUndefined();
  });

  it('refuses an object, a bare sign and an empty text, and gives equal numbers equal keys', () => {
    for (const input of [{}, [], '', '   ', '+', '-', '-.', undefined, true]) expect(decimalKey(input)).toBeUndefined();
    expect(decimalKey('100')).toBe(decimalKey(1e2));
    expect(decimalKey(' 0100.00 ')).toBe('100');
  });

  it('gives no key for a class that is not ordered', () => {
    for (const dataClass of ['text', 'other', 'number']) expect(temporalKey(dataClass, '2022-09-10')).toBeUndefined();
  });
});

describe('the keys of generated canonical values order as the contract comparators do', () => {
  const next = generator(20240229);
  const instant = (zone: string): string => {
    const base = `${pad(2000 + Math.floor(next() * 40), 4)}-${pad(1 + Math.floor(next() * 12), 2)}-${pad(1 + Math.floor(next() * 28), 2)}`;
    const clock = `${pad(Math.floor(next() * 24), 2)}:${pad(Math.floor(next() * 60), 2)}:${pad(Math.floor(next() * 60), 2)}`;
    const digits = Math.floor(next() * 10);
    const fraction = digits === 0 ? '' : `.${Array.from({ length: digits }, () => String(Math.floor(next() * 10))).join('')}`;
    return `${base}T${clock}${fraction}${zone}`;
  };
  const decimal = (): string => {
    const whole = String(Math.floor(next() * 10 ** Math.floor(next() * 8)));
    const fraction = Math.floor(next() * 3) === 0 ? '' : String(Math.floor(next() * 10 ** 4)).padStart(4, '0').replace(/0+$/u, '');
    const magnitude = fraction === '' ? whole : `${whole}.${fraction}`;
    return magnitude !== '0' && next() < 0.4 ? `-${magnitude}` : magnitude;
  };
  const pairs = <T>(make: () => T): [T, T][] => Array.from({ length: 300 }, () => [make(), make()]);

  const keyOf = (dataClass: string, text: string): string => temporalKey(dataClass, text) ?? '';

  it('for UTC instants (compareDateTimes)', () => {
    for (const [left, right] of pairs(() => instant('Z'))) {
      expect(sign(compareValues('dateTime', keyOf('dateTime', left), keyOf('dateTime', right))), `${left} ${right}`).toBe(sign(compareDateTimes(left, right)));
    }
  });

  it('for local date-times (compareLocalDateTimes)', () => {
    for (const [left, right] of pairs(() => instant(''))) {
      expect(sign(compareValues('localDateTime', keyOf('localDateTime', left), keyOf('localDateTime', right))), `${left} ${right}`).toBe(sign(compareLocalDateTimes(left, right)));
    }
  });

  it('for dates (compareDates)', () => {
    for (const [left, right] of pairs(() => instant('').slice(0, 10))) {
      expect(sign(compareValues('date', keyOf('date', left), keyOf('date', right))), `${left} ${right}`).toBe(sign(compareDates(left, right)));
    }
  });

  it('for canonical decimals (compareNumbers)', () => {
    for (const [left, right] of pairs(decimal)) {
      expect(decimalKey(left), left).toBe(left);
      expect(sign(compareValues('number', decimalKey(left) ?? '', decimalKey(right) ?? '')), `${left} ${right}`).toBe(sign(compareNumbers(left, right)));
    }
  });

  it('keeps the pairs from being all equal, so the agreement means something', () => {
    const orders = new Set(pairs(() => instant('Z')).map(([left, right]) => sign(compareDateTimes(left, right))));
    expect(orders).toEqual(new Set([-1, 1]));
  });
});
