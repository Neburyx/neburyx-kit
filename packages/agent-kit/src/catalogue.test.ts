import { describe, expect, it } from 'vitest';
import { catalogueFailures } from './index.ts';
import { descriptorOf } from '../test-support/tool-fixtures.ts';

const catalogue = (...names: string[]) => names.map((name) => descriptorOf(name));

describe('the catalogue check', () => {
  it('lists a tool named answer', () => {
    expect(catalogueFailures(catalogue('get_items', 'answer'))).toEqual([{ code: 'answer-tool', name: 'answer' }]);
  });

  it('lists a lookup by the default rule, and not a name that only starts like one', () => {
    expect(catalogueFailures(catalogue('lookup_entity', 'entity_lookup', 'lookups_count'))).toEqual([
      { code: 'lookup-tool', name: 'lookup_entity' },
      { code: 'lookup-tool', name: 'entity_lookup' },
    ]);
  });

  it('uses the caller\'s lookup names instead of the default rule', () => {
    expect(catalogueFailures(catalogue('fetch_remote', 'entity_lookup'), { lookupNames: ['fetch_remote'] })).toEqual([{ code: 'lookup-tool', name: 'fetch_remote' }]);
  });

  it('lists a duplicate name', () => {
    expect(catalogueFailures(catalogue('get_items', 'get_items'))).toEqual([{ code: 'duplicate-name', name: 'get_items' }]);
  });

  it('lists each missing and each unexpected name, and nothing when the catalogue is the expected one', () => {
    expect(catalogueFailures(catalogue('a', 'b'), { expected: ['b', 'c'] })).toEqual([
      { code: 'missing', name: 'c' },
      { code: 'unexpected', name: 'a' },
    ]);
    expect(catalogueFailures(catalogue('a', 'b'), { expected: ['b', 'a'] })).toEqual([]);
  });

  it('lists nothing for valid tools without an expected list', () => {
    expect(catalogueFailures(catalogue('get_items', 'find_paths'))).toEqual([]);
  });
});
