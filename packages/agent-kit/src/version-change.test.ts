import { describe, expect, it } from 'vitest';
import { checkVersionChange } from './index.ts';
import { descriptorOf } from '../test-support/tool-fixtures.ts';

const changedInput = { type: 'object', properties: { item: { type: 'string' }, extra: { type: 'string' } }, required: ['item'], additionalProperties: false };
const codes = (previous: ReturnType<typeof descriptorOf>, next: ReturnType<typeof descriptorOf>): string[] => checkVersionChange(previous, next).map((issue) => issue.code);

describe('the version rule for a descriptor change', () => {
  it.each([
    ['an equal major version', '1.4.0', '1.5.0'],
    ['a lower major version', '2.0.0', '1.9.0'],
  ])('requires a higher major version for a changed input schema: %s', (_name, previous, next) => {
    expect(codes(descriptorOf('t', { version: previous }), descriptorOf('t', { version: next, inputSchema: changedInput }))).toEqual(['major-required']);
  });

  it('requires a higher major version for a changed output schema', () => {
    expect(codes(descriptorOf('t'), descriptorOf('t', { outputSchema: { type: 'object' } }))).toEqual(['major-required']);
  });

  it('accepts a changed schema under a higher major version', () => {
    expect(codes(descriptorOf('t', { version: '1.4.0' }), descriptorOf('t', { version: '2.0.0', inputSchema: changedInput }))).toEqual([]);
  });

  it('ignores the order of keys in a schema', () => {
    const reordered = { additionalProperties: false, required: ['item'], properties: { item: { type: 'string' } }, type: 'object' };
    expect(codes(descriptorOf('t'), descriptorOf('t', { inputSchema: reordered }))).toEqual([]);
  });

  it('refuses a lowered version under equal schemas and accepts a raised one', () => {
    expect(codes(descriptorOf('t', { version: '1.2.0' }), descriptorOf('t', { version: '1.1.9' }))).toEqual(['version-lowered']);
    for (const next of ['1.2.0', '1.2.1', '1.3.0', '2.0.0']) expect(codes(descriptorOf('t', { version: '1.2.0' }), descriptorOf('t', { version: next }))).toEqual([]);
  });

  it('refuses another name or kind', () => {
    expect(codes(descriptorOf('t'), descriptorOf('u'))).toEqual(['name-changed']);
    expect(codes(descriptorOf('t'), descriptorOf('t', { kind: 'analysis' }))).toEqual(['kind-changed']);
  });

  it.each([
    ['a release is higher than its prerelease', '2.0.0-rc.1', '2.0.0', []],
    ['a prerelease is lower than its release', '2.0.0', '2.0.0-rc.1', ['version-lowered']],
    ['numeric identifiers compare as numbers', '1.0.0-alpha.2', '1.0.0-alpha.10', []],
    ['a numeric identifier is lower than a word', '1.0.0-alpha.1', '1.0.0-alpha.beta', []],
    ['a shorter prerelease list is lower', '1.0.0-alpha.1', '1.0.0-alpha', ['version-lowered']],
    ['build metadata is ignored', '1.0.0+b2', '1.0.0+b1', []],
  ])('follows the precedence rules: %s', (_name, previous, next, expected) => {
    expect(codes(descriptorOf('t', { version: previous }), descriptorOf('t', { version: next }))).toEqual(expected);
  });
});
