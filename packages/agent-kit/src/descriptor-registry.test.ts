import { listFixtures } from '@neburyx-kit/contracts/testing';
import { describe, expect, it } from 'vitest';
import { DUPLICATE_NAME_CODE, createDescriptorRegistry } from './descriptor-registry.ts';

const valid = listFixtures('tool-descriptor', 'valid');
const invalid = listFixtures('tool-descriptor', 'invalid');
const semanticInvalid = listFixtures('tool-descriptor', 'semantic-invalid');

describe('the descriptor registry', () => {
  it('holds a descriptor of each kind, returns it by name and lists them in name order', () => {
    expect(new Set(valid.map((fixture) => (fixture.value as { kind: string }).kind))).toEqual(new Set(['read', 'analysis', 'screening']));
    const registry = createDescriptorRegistry();
    const renamed = [...valid].reverse().map((fixture, index) => ({ ...(fixture.value as object), name: `tool_${String.fromCharCode(99 - index)}` }));
    for (const descriptor of renamed) expect(registry.register(descriptor).ok).toBe(true);
    expect(registry.list().map((descriptor) => descriptor.name)).toEqual(['tool_a', 'tool_b', 'tool_c']);
    expect(registry.get('tool_b')?.name).toBe('tool_b');
    expect(registry.get('missing')).toBeUndefined();
  });

  it.each([...invalid, ...semanticInvalid].map((fixture) => [`${fixture.kind}/${fixture.name}`, fixture.value] as const))('refuses %s with the contract\'s issues and leaves the registry unchanged', (_name, value) => {
    const registry = createDescriptorRegistry();
    const result = registry.register(value);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
    expect(registry.list()).toEqual([]);
  });

  it('refuses a descriptor with no input schema and one of a fourth kind, by the issue path', () => {
    const base = valid[0]?.value as Record<string, unknown>;
    const { inputSchema: _dropped, ...withoutInput } = base;
    const registry = createDescriptorRegistry();
    const missing = registry.register(withoutInput);
    expect(missing.ok ? [] : missing.issues.map((issue) => issue.path)).toContain('inputSchema');
    const other = registry.register({ ...base, kind: 'lookup' });
    expect(other.ok ? [] : other.issues.map((issue) => issue.path)).toContain('kind');
    expect(registry.list()).toEqual([]);
  });

  it('refuses a second descriptor under a name already held and keeps the first', () => {
    const registry = createDescriptorRegistry();
    const first = valid[0]?.value as Record<string, unknown>;
    expect(registry.register(first).ok).toBe(true);
    const second = registry.register({ ...first, version: '2.0.0', costClass: 'high' });
    expect(second).toEqual({ ok: false, issues: [{ path: 'name', code: DUPLICATE_NAME_CODE }] });
    expect(registry.get(String(first['name']))).toMatchObject({ version: first['version'] });
    expect(registry.list()).toHaveLength(1);
  });

  it.each([[undefined], [null], ['text'], [7], [[]]])('refuses an input that is not an object (%j) and does not throw', (input) => {
    const registry = createDescriptorRegistry();
    expect(() => registry.register(input)).not.toThrow();
    expect(registry.register(input).ok).toBe(false);
    expect(registry.list()).toEqual([]);
  });
});
