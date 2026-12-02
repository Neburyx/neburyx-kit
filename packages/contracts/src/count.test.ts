import { describe, expect, it } from 'vitest';
import { countLabelSchema, countScopeSchema, parseCountLabel, parseCountScope } from './count.ts';
import { compileShape, createAjv, listFixtures, listSchemaFiles } from './testing/schema-files.ts';

const files = listSchemaFiles();
const ajv = createAjv(files);

const shapes = [
  { name: 'count-label', binding: countLabelSchema },
  { name: 'count-scope', binding: countScopeSchema },
];

describe.each(shapes)('$name fixtures', ({ name, binding }) => {
  const validate = compileShape(ajv, files, name);
  const invalid = listFixtures(name, 'invalid');
  const valid = listFixtures(name, 'valid');

  it('has both kinds of fixture', () => {
    expect(valid.length).toBeGreaterThan(0);
    expect(invalid.length).toBeGreaterThan(0);
  });

  it.each(invalid)('refuses $name in the schema and the binding', (fixture) => {
    expect(validate(fixture.value)).toBe(false);
    expect(binding.safeParse(fixture.value).success).toBe(false);
  });

  it.each(valid)('accepts $name in the schema and the binding', (fixture) => {
    expect(validate(fixture.value)).toBe(true);
    expect(binding.safeParse(fixture.value).success).toBe(true);
  });
});

describe('values JSON cannot hold', () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 10n])('refuses %s as a count value', (value) => {
    expect(parseCountLabel({ quality: 'exact', value, scope: 'input' }).ok).toBe(false);
  });
});

describe('parsers', () => {
  it('returns the count when it is valid', () => {
    expect(parseCountLabel({ quality: 'unknown', scope: 'input' })).toEqual({ ok: true, value: { quality: 'unknown', scope: 'input' } });
  });

  it('reports where it failed and never the value', () => {
    const result = parseCountLabel({ quality: 'exact', value: -5, scope: 'input' });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('-5');
  });

  it('parses a scope', () => {
    expect(parseCountScope('input:page-2').ok).toBe(true);
    expect(parseCountScope('Input').ok).toBe(false);
  });
});
