import { describe, expect, it } from 'vitest';
import { NORMALIZATION_VERSION, normalizeIdentifier, normalizeName } from './index.ts';

describe('normalizing a name', () => {
  it('gives the same words for case, accents, punctuation, spacing and compatibility forms', () => {
    const expected = ['jose', 'maria', 'garcia', 'lopez'];
    for (const text of ['José María García-López', 'JOSE  MARIA  GARCIA LOPEZ', 'jose, maria; garcia/lopez', 'Ｊｏｓｅ Ｍａｒｉａ Ｇａｒｃｉａ Ｌｏｐｅｚ', 'José María García López']) expect(normalizeName(text)).toEqual(expected);
  });

  it('keeps the words in order, folds the German sharp s and keeps digits', () => {
    expect(normalizeName('Straße 7 Beta')).toEqual(['strasse', '7', 'beta']);
    expect(normalizeName('Beta Straße')).toEqual(['beta', 'strasse']);
  });

  it('gives no words for text with no letter or digit, and for the empty string', () => {
    expect(normalizeName('!!! --- ...')).toEqual([]);
    expect(normalizeName('')).toEqual([]);
  });
});

describe('normalizing an identifier', () => {
  it('keeps only letters and digits, folded', () => {
    for (const text of ['+1 (555) 010-0142', '1.555.010.0142', '１ ５５５ ０１０ ０１４２']) expect(normalizeIdentifier(text)).toBe('15550100142');
    expect(normalizeIdentifier('Quentrix@Example.TEST')).toBe('quentrixexampletest');
    expect(normalizeIdentifier('ＡＢ－１２')).toBe('ab12');
  });

  it('gives the empty string for text with no letter or digit', () => {
    expect(normalizeIdentifier(' - / . ')).toBe('');
  });
});

it('exports the version of the rules', () => {
  expect(NORMALIZATION_VERSION).toBe(1);
});
